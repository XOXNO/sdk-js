import { Buffer } from 'buffer'
import { StrKey, contract, xdr } from '@stellar/stellar-sdk'
import { z } from 'zod'

import { xdrField, xdrType } from '../xdr-compat'
import { artifacts, entries } from './spec.generated'

const governanceArtifacts = [
  'releaseGovernance',
  'mainnetGovernance',
  'testnetGovernance',
] as const
const controllerArtifacts = ['releaseController', 'deployedController'] as const
const priceArtifacts = [
  'releasePriceAggregator',
  'mainnetPriceAggregator',
  'testnetPriceAggregator',
] as const

type Artifact = keyof typeof artifacts

export type StellarGovernanceContract =
  | 'governance'
  | 'controller'
  | 'priceAggregator'
  | 'curator'

export interface StellarGovernanceDeploymentAbi {
  governance: (typeof governanceArtifacts)[number]
  controller: (typeof controllerArtifacts)[number]
  priceAggregator: (typeof priceArtifacts)[number]
}

export const STELLAR_GOVERNANCE_V210_ABI: StellarGovernanceDeploymentAbi = {
  governance: 'releaseGovernance',
  controller: 'releaseController',
  priceAggregator: 'releasePriceAggregator',
}

export function identifyStellarGovernanceAbi(
  hashes: Record<keyof StellarGovernanceDeploymentAbi, string>,
): StellarGovernanceDeploymentAbi | null {
  const governance = governanceArtifacts.find(
    (name) => artifacts[name].sha256 === hashes.governance,
  )
  const controller = controllerArtifacts.find(
    (name) => artifacts[name].sha256 === hashes.controller,
  )
  const priceAggregator = priceArtifacts.find(
    (name) => artifacts[name].sha256 === hashes.priceAggregator,
  )

  return governance && controller && priceAggregator
    ? { governance, controller, priceAggregator }
    : null
}

const parsedSpecs = new Map<Artifact, contract.Spec>()

export function getStellarGovernanceSpec(
  abi: StellarGovernanceDeploymentAbi,
  target: StellarGovernanceContract,
): contract.Spec {
  const artifact = target === 'curator' ? 'releaseCurator' : abi[target]
  const cached = parsedSpecs.get(artifact)
  if (cached) return cached

  const spec = new contract.Spec(artifacts[artifact].entries.map((index) => entries[index]))
  parsedSpecs.set(artifact, spec)
  return spec
}

export type StellarGovernanceField =
  | { kind: 'address' | 'bool' | 'symbol' | 'string' | 'scVal' }
  | { kind: 'integer'; bits: 32 | 64 | 128 | 256; signed: boolean }
  | { kind: 'bytes'; length?: number }
  | { kind: 'option' | 'list'; field: StellarGovernanceField }
  | { kind: 'tuple'; fields: StellarGovernanceField[] }
  | { kind: 'struct'; fields: Record<string, StellarGovernanceField> }
  | { kind: 'union'; variants: Record<string, StellarGovernanceField[]> }
  | { kind: 'enum'; variants: Record<string, number> }

const address = z
  .string()
  .refine(
    (value) => StrKey.isValidContract(value) || StrKey.isValidEd25519PublicKey(value),
    'Invalid Stellar address',
  )
export const stellarContractAddressSchema = z
  .string()
  .refine(StrKey.isValidContract, 'Invalid Stellar contract address')
const symbol = z.string().regex(/^[A-Za-z0-9_]{1,32}$/, 'Invalid Soroban symbol')
const decimalInteger = z
  .string()
  .regex(/^-?(?:0|[1-9]\d*)$/)
  .transform((value) => BigInt(value))
const hex = z.string().regex(/^(?:[\da-fA-F]{2})*$/, 'Enter hexadecimal bytes')

function structField(spec: contract.Spec, udt: xdr.ScSpecUdtStructV0): StellarGovernanceField {
  const fields = xdrField(udt, 'fields').map(
    (field) =>
      [
        xdrField(field, 'name').toString(),
        readSpecField(spec, xdrField(field, 'type')),
      ] as const,
  )
  if (fields.every(([name], index) => name === String(index))) {
    return { kind: 'tuple', fields: fields.map(([, field]) => field) }
  }
  return { kind: 'struct', fields: Object.fromEntries(fields) }
}

function unionField(spec: contract.Spec, udt: xdr.ScSpecUdtUnionV0): StellarGovernanceField {
  const variants = xdrField(udt, 'cases').map((entry) => {
    if (xdrType(entry) === 'scSpecUdtUnionCaseVoidV0') {
      return [xdrField(xdrField(entry, 'voidCase'), 'name').toString(), []] as const
    }
    const tuple = xdrField(entry, 'tupleCase')
    const name = xdrField(tuple, 'name').toString()
    const fields = xdrField(tuple, 'type').map((type) => readSpecField(spec, type))
    return [name, fields] as const
  })
  return { kind: 'union', variants: Object.fromEntries(variants) }
}

function userTypeField(spec: contract.Spec, name: string): StellarGovernanceField {
  const udt = spec.findEntry(name)
  switch (xdrType(udt)) {
    case 'scSpecEntryUdtStructV0':
      return structField(spec, xdrField(udt, 'udtStructV0'))
    case 'scSpecEntryUdtUnionV0':
      return unionField(spec, xdrField(udt, 'udtUnionV0'))
    case 'scSpecEntryUdtEnumV0':
      return {
        kind: 'enum',
        variants: Object.fromEntries(
          xdrField(xdrField(udt, 'udtEnumV0'), 'cases').map((entry) => [
            xdrField(entry, 'name').toString(),
            xdrField(entry, 'value'),
          ]),
        ),
      }
    default:
      throw new Error(`Unsupported governance type: ${name}`)
  }
}

export function readSpecField(
  spec: contract.Spec,
  type: xdr.ScSpecTypeDef,
): StellarGovernanceField {
  switch (xdrType(type)) {
    case 'scSpecTypeAddress':
      return { kind: 'address' }
    case 'scSpecTypeBool':
      return { kind: 'bool' }
    case 'scSpecTypeSymbol':
      return { kind: 'symbol' }
    case 'scSpecTypeString':
      return { kind: 'string' }
    case 'scSpecTypeVal':
      return { kind: 'scVal' }
    case 'scSpecTypeI32':
      return { kind: 'integer', bits: 32, signed: true }
    case 'scSpecTypeU32':
      return { kind: 'integer', bits: 32, signed: false }
    case 'scSpecTypeI64':
      return { kind: 'integer', bits: 64, signed: true }
    case 'scSpecTypeU64':
      return { kind: 'integer', bits: 64, signed: false }
    case 'scSpecTypeI128':
      return { kind: 'integer', bits: 128, signed: true }
    case 'scSpecTypeU128':
      return { kind: 'integer', bits: 128, signed: false }
    case 'scSpecTypeI256':
      return { kind: 'integer', bits: 256, signed: true }
    case 'scSpecTypeU256':
      return { kind: 'integer', bits: 256, signed: false }
    case 'scSpecTypeBytes':
      return { kind: 'bytes' }
    case 'scSpecTypeBytesN':
      return { kind: 'bytes', length: xdrField(xdrField(type, 'bytesN'), 'n') }
    case 'scSpecTypeOption':
      return {
        kind: 'option',
        field: readSpecField(spec, xdrField(xdrField(type, 'option'), 'valueType')),
      }
    case 'scSpecTypeVec':
      return {
        kind: 'list',
        field: readSpecField(spec, xdrField(xdrField(type, 'vec'), 'elementType')),
      }
    case 'scSpecTypeTuple':
      return {
        kind: 'tuple',
        fields: xdrField(xdrField(type, 'tuple'), 'valueTypes').map((field) =>
          readSpecField(spec, field),
        ),
      }
    case 'scSpecTypeUdt':
      return userTypeField(spec, xdrField(xdrField(type, 'udt'), 'name').toString())
    default:
      throw new Error(`Unsupported governance field ${xdrType(type)}`)
  }
}

function tupleSchema(fields: StellarGovernanceField[]): z.ZodType<unknown> {
  const [first, ...rest] = fields.map(governanceFieldSchema)
  return first ? z.tuple([first, ...rest]) : z.tuple([])
}

export function governanceFieldSchema(field: StellarGovernanceField): z.ZodType<unknown> {
  switch (field.kind) {
    case 'address':
      return address
    case 'bool':
      return z.boolean()
    case 'symbol':
      return symbol
    case 'string':
      return z.string()
    case 'scVal':
      return z.instanceof(xdr.ScVal)
    case 'integer': {
      const limit = 1n << BigInt(field.signed ? field.bits - 1 : field.bits)
      const bounds = z
        .bigint()
        .min(field.signed ? -limit : 0n)
        .max(limit - 1n)
      const parsed = z
        .union([
          z.bigint(),
          z
            .number()
            .int()
            .safe()
            .transform((value) => BigInt(value)),
          decimalInteger,
        ])
        .pipe(bounds)
      return field.bits === 32 ? parsed.transform(Number) : parsed
    }
    case 'bytes': {
      const bytes = z.union([
        z.instanceof(Uint8Array),
        hex.transform((value) => Uint8Array.from(Buffer.from(value, 'hex'))),
      ])
      const length = field.length
      return length === undefined
        ? bytes
        : bytes.refine((value) => value.length === length, `Expected ${length} bytes`)
    }
    case 'option':
      return governanceFieldSchema(field.field)
        .nullish()
        .transform((value) => value ?? undefined)
    case 'list':
      return z.array(governanceFieldSchema(field.field))
    case 'tuple':
      return tupleSchema(field.fields)
    case 'struct':
      return z
        .object(
          Object.fromEntries(
            Object.entries(field.fields).map(([name, value]) => [
              name,
              governanceFieldSchema(value),
            ]),
          ),
        )
        .strict()
    case 'union': {
      const cases = Object.entries(field.variants).map(([name, args]) =>
        args.length
          ? z.object({ tag: z.literal(name), values: tupleSchema(args) }).strict()
          : z.object({ tag: z.literal(name) }).strict(),
      )
      const [first, second, ...rest] = cases
      if (!first) return z.never()
      return second ? z.discriminatedUnion('tag', [first, second, ...rest]) : first
    }
    case 'enum':
      return z
        .number()
        .refine((value) => Object.values(field.variants).includes(value), 'Unknown enum value')
  }
}

export function encodeGovernanceValue(
  spec: contract.Spec,
  type: xdr.ScSpecTypeDef,
  value: unknown,
): xdr.ScVal {
  const parsed = governanceFieldSchema(readSpecField(spec, type)).parse(value)
  return spec.nativeToScVal(parsed, type)
}

export function decodeGovernanceValue(
  spec: contract.Spec,
  type: xdr.ScSpecTypeDef,
  value: xdr.ScVal,
): unknown {
  const field = readSpecField(spec, type)
  const native =
    field.kind === 'scVal'
      ? value
      : field.kind === 'list' && field.field.kind === 'scVal'
        ? xdrField(value, 'vec')
        : spec.scValToNative<unknown>(value, type)
  const parsed = governanceFieldSchema(field).parse(native)
  if (spec.nativeToScVal(parsed, type).toXDR('base64') !== value.toXDR('base64')) {
    throw new Error('Value does not match the canonical governance ABI')
  }
  return parsed
}

export function encodeGovernanceArgs(
  spec: contract.Spec,
  method: string,
  args: readonly unknown[],
): xdr.ScVal[] {
  const inputs = xdrField(spec.getFunc(method), 'inputs')
  if (inputs.length !== args.length) throw new Error(`Wrong argument count for ${method}`)
  return inputs.map((input, index) =>
    encodeGovernanceValue(spec, xdrField(input, 'type'), args[index]),
  )
}

export function decodeGovernanceArgs(
  spec: contract.Spec,
  method: string,
  args: readonly xdr.ScVal[],
): Record<string, unknown> {
  const inputs = xdrField(spec.getFunc(method), 'inputs')
  if (inputs.length !== args.length) throw new Error(`Wrong argument count for ${method}`)
  return Object.fromEntries(
    inputs.map((input, index) => [
      xdrField(input, 'name').toString(),
      decodeGovernanceValue(spec, xdrField(input, 'type'), args[index]),
    ]),
  )
}

export function decodeStellarOracleConfig(
  abi: StellarGovernanceDeploymentAbi,
  value: xdr.ScVal,
): unknown {
  const spec = getStellarGovernanceSpec(abi, 'priceAggregator')
  const [type] = xdrField(spec.getFunc('oracle'), 'outputs')
  return decodeGovernanceValue(spec, type, value)
}
