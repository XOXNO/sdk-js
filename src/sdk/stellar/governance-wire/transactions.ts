import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  StrKey,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk'
import { z } from 'zod'

import { STELLAR_NETWORK_PASSPHRASE } from '../contracts'
import type { StellarGovernanceBuilderOptions } from '../lending'
import { xdrField, xdrType } from '../xdr-compat'
import {
  decodeGovernanceArgs,
  encodeGovernanceArgs,
  getStellarGovernanceSpec,
  stellarContractAddressSchema,
  type StellarGovernanceContract,
  type StellarGovernanceDeploymentAbi,
} from './abi'
import {
  decodeStellarAdminOperation,
  decodeStellarScheduledOperation,
  readScheduledArgs,
  stellarScheduledOperationSchema,
  wrapSelfOperation,
  type StellarGovernanceAction,
  type StellarScheduledOperation,
} from './actions'

const immediateMethods = [
  'accept_ownership',
  'add_spoke',
  'create_hub',
  'create_liquidity_pool',
  'deactivate_position_manager',
  'pause',
  'revoke_blend_pool',
  'revoke_role_immediate',
  'set_sanity_band',
  'set_spoke_asset_flags',
  'suspend_curator_registrar',
] as const

const methodSchema = z.enum([
  ...immediateMethods,
  'propose',
  'propose_canceller_reset',
  'execute',
  'execute_self',
  'execute_canceller_reset',
  'cancel',
])

const invocationSchema = z.object({
  source: z.string().refine(StrKey.isValidEd25519PublicKey),
  operationSource: z.undefined(),
  contractAddress: stellarContractAddressSchema,
  method: methodSchema,
  argsXdr: z.array(z.string()),
})

export type StellarGovernanceInvocation = z.infer<typeof invocationSchema>
export type StellarGovernanceNetwork = StellarGovernanceBuilderOptions['network']

export interface BuiltStellarGovernanceTx {
  xdr: string
  invocation: StellarGovernanceInvocation
}

export function readStellarGovernanceInvocation(
  xdrEnvelope: string,
  network: StellarGovernanceNetwork,
): StellarGovernanceInvocation {
  const transaction = TransactionBuilder.fromXDR(
    xdrEnvelope,
    STELLAR_NETWORK_PASSPHRASE[network],
  )
  if (
    !(transaction instanceof Transaction) ||
    transaction.operations.length !== 1 ||
    transaction.signatures.length !== 0
  ) {
    throw new Error('Expected one unsigned Stellar Governance invocation')
  }
  const [operation] = transaction.operations
  if (
    operation.type !== 'invokeHostFunction' ||
    xdrType(operation.func) !== 'hostFunctionTypeInvokeContract'
  ) {
    throw new Error('Expected a Soroban invoke-contract operation')
  }
  const call = xdrField(operation.func, 'invokeContract')
  return invocationSchema.parse({
    source: transaction.source,
    operationSource: operation.source,
    contractAddress: Address.fromScAddress(xdrField(call, 'contractAddress')).toString(),
    method: xdrField(call, 'functionName').toString(),
    argsXdr: xdrField(call, 'args').map((arg) => arg.toXDR('base64')),
  })
}

export function validateStellarGovernanceTransaction(
  abi: StellarGovernanceDeploymentAbi,
  xdrEnvelope: string,
  network: StellarGovernanceNetwork,
  governanceAddress: string,
): StellarGovernanceInvocation {
  const invocation = readStellarGovernanceInvocation(xdrEnvelope, network)
  if (invocation.contractAddress !== governanceAddress)
    throw new Error('Invalid governance transaction target')
  const spec = getStellarGovernanceSpec(abi, 'governance')
  decodeGovernanceArgs(spec, invocation.method, readScheduledArgs(invocation.argsXdr))
  return invocation
}

export function verifyStellarGovernanceInvocation(
  xdrEnvelope: string,
  network: StellarGovernanceNetwork,
  expected: StellarGovernanceInvocation,
): void {
  const actual = readStellarGovernanceInvocation(xdrEnvelope, network)
  if (
    actual.source !== expected.source ||
    actual.contractAddress !== expected.contractAddress ||
    actual.method !== expected.method ||
    actual.argsXdr.length !== expected.argsXdr.length ||
    actual.argsXdr.some((value, index) => value !== expected.argsXdr[index])
  ) {
    throw new Error('Prepared transaction differs from the reviewed governance invocation')
  }
}

function build(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  method: z.infer<typeof methodSchema>,
  args: readonly unknown[],
): BuiltStellarGovernanceTx {
  const spec = getStellarGovernanceSpec(abi, 'governance')
  const params = encodeGovernanceArgs(spec, method, args)
  const source = opts.sourceAccount ?? opts.caller
  const contractAddress = stellarContractAddressSchema.parse(opts.governanceAddress)
  const tx = new TransactionBuilder(new Account(source, opts.sourceSequence), {
    fee: opts.fee ?? BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE[opts.network],
  })
    .addOperation(new Contract(contractAddress).call(method, ...params))
    .setTimeout(opts.timeoutSeconds ?? 300)
    .build()

  const invocation = invocationSchema.parse({
    source,
    contractAddress,
    method,
    argsXdr: params.map((arg) => arg.toXDR('base64')),
  })
  const xdr = tx.toXDR()
  verifyStellarGovernanceInvocation(xdr, opts.network, invocation)
  return { xdr, invocation }
}

export function buildStellarGovernanceActionTx(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  action: StellarGovernanceAction,
  values: unknown[],
  salt: string,
): BuiltStellarGovernanceTx {
  const operation = values.length ? { tag: action, values } : { tag: action }
  return build(abi, opts, 'propose', [opts.caller, operation, salt])
}

export function buildStellarGovernanceImmediateTx(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  method: (typeof immediateMethods)[number],
  args: readonly unknown[],
): BuiltStellarGovernanceTx {
  return build(abi, opts, z.enum(immediateMethods).parse(method), args)
}

export function buildStellarGovernanceCancelOperationTx(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  operationId: string,
): BuiltStellarGovernanceTx {
  return build(abi, opts, 'cancel', [opts.caller, operationId])
}

export function buildStellarGovernanceProposeResetTx(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  cancellers: string[],
  salt: string,
): BuiltStellarGovernanceTx {
  return build(abi, opts, 'propose_canceller_reset', [cancellers, salt])
}

export function buildStellarGovernanceExecuteOperationTx(
  abi: StellarGovernanceDeploymentAbi,
  opts: StellarGovernanceBuilderOptions,
  target: StellarGovernanceContract,
  scheduled: StellarScheduledOperation,
): BuiltStellarGovernanceTx {
  const operation = stellarScheduledOperationSchema.parse(scheduled)
  const decoded = decodeStellarScheduledOperation(abi, target, operation)
  if (!decoded) throw new Error('Scheduled call does not match a governance action')

  if ((operation.targetAddress === opts.governanceAddress) !== (target === 'governance')) {
    throw new Error('Scheduled target does not match the execution path')
  }

  const args = readScheduledArgs(operation.argsXdr)
  const prefix = abi.governance === 'releaseGovernance' ? [] : [undefined]
  if (decoded.action === 'CancellerReset') {
    const cancellers = xdrField(args[0], 'vec')?.map((address) =>
      Address.fromScVal(address).toString(),
    )
    return build(abi, opts, 'execute_canceller_reset', [...prefix, cancellers, operation.salt])
  }

  if (target === 'governance') {
    const action = decodeStellarAdminOperation(abi, wrapSelfOperation(decoded.action, args))
    return build(abi, opts, 'execute_self', [...prefix, action, operation.salt])
  }

  return build(abi, opts, 'execute', [
    ...prefix,
    operation.targetAddress,
    operation.functionName,
    args,
    operation.predecessor,
    operation.salt,
  ])
}
