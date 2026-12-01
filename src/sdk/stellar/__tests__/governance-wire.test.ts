import { Address, xdr } from '@stellar/stellar-sdk'

import {
  buildStellarGovernanceActionTx,
  buildStellarGovernanceExecuteOperationTx,
  decodeStellarScheduledOperation,
  getStellarGovernanceSpec,
  identifyStellarGovernanceAction,
  identifyStellarGovernanceAbi,
  listStellarGovernanceActions,
  STELLAR_GOVERNANCE_V210_ABI,
  verifyStellarGovernanceInvocation,
  type StellarGovernanceField,
} from '../governance-wire'
import { decodeStellarAdminOperation } from '../governance-wire/actions'
import type { StellarGovernanceBuilderOptions } from '../lending'

const caller = 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR'
const governance = 'CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ'
const controller = 'CABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGCK3'
const salt = 'ab'.repeat(32)
const predecessor = '00'.repeat(32)
const abi = STELLAR_GOVERNANCE_V210_ABI
const opts: StellarGovernanceBuilderOptions = {
  network: 'testnet',
  caller,
  sourceSequence: '25',
  governanceAddress: governance,
}
const functions = listStellarGovernanceActions(abi)

function example(field: StellarGovernanceField, variants: string[] = []): unknown {
  switch (field.kind) {
    case 'address':
      return controller
    case 'bool':
      return true
    case 'bytes':
      return 'ab'.repeat(field.length ?? 4)
    case 'string':
      return 'Governance fixture'
    case 'symbol':
      return 'PROPOSER'
    case 'scVal':
      return xdr.ScVal.scvVoid()
    case 'integer':
      return field.bits === 32 ? 7 : '72057594037927936'
    case 'option':
      return null
    case 'list':
      return [example(field.field, variants)]
    case 'struct':
      return Object.fromEntries(
        Object.entries(field.fields).map(([name, value]) => [name, example(value, variants)]),
      )
    case 'tuple':
      return field.fields.map((value) => example(value, variants))
    case 'enum':
      return Object.values(field.variants)[0]
    case 'union': {
      const preferred = variants.find((name) => field.variants[name])
      const tag = preferred ?? Object.keys(field.variants)[0]
      const args = field.variants[tag]
      return args.length
        ? { tag, values: args.map((value) => example(value, variants)) }
        : { tag }
    }
  }
}

const xdrVal = (value: string) => xdr.ScVal.fromXDR(value, 'base64')

describe('versioned Stellar governance ABI', () => {
  it('encodes every proposal variant as its exact Soroban union and ties external methods to the target specs', () => {
    expect(functions).toHaveLength(41)
    for (const action of functions) {
      const values = action.arguments.map((value) => example(value))
      const tx = buildStellarGovernanceActionTx(abi, opts, action.id, values, salt)
      const operation = xdrVal(tx.invocation.argsXdr[1])
      expect(decodeStellarAdminOperation(abi, operation)).toMatchObject({ tag: action.id })
      verifyStellarGovernanceInvocation(tx.xdr, opts.network, tx.invocation)
      if (action.target !== 'governance') {
        expect(
          getStellarGovernanceSpec(abi, action.target)
            .getFunc(action.method)
            .name()
            .toString(),
        ).toBe(action.method)
      }
    }
  })

  it.each(['Feed', 'Scaled', 'AquariusLp', 'AquariusStableLp', 'CurveStableLp'])(
    'encodes the %s oracle source and decodes the scheduled set_oracle arguments',
    (source) => {
      const action = functions.find((item) => item.id === 'ConfigureAssetOracle')
      if (!action) throw new Error('Contract lacks ConfigureAssetOracle')
      const values = action.arguments.map((value) => example(value, [source, 'Chainlink']))
      const proposal = buildStellarGovernanceActionTx(abi, opts, action.id, values, salt)
      const [arg] = xdrVal(proposal.invocation.argsXdr[1]).vec()?.slice(1) ?? []
      const fields = new Map(
        arg.map()?.map((entry) => [entry.key().sym().toString(), entry.val().toXDR('base64')]),
      )
      expect(
        decodeStellarScheduledOperation(abi, 'priceAggregator', {
          functionName: 'set_oracle',
          argsXdr: [fields.get('key') ?? '', fields.get('oracle') ?? ''],
        }),
      ).toMatchObject({
        action: 'ConfigureAssetOracle',
        values: { oracle: { sources: [{ tag: source }] } },
      })
    },
  )

  it('rejects malformed, overflowing and wrong-arity transaction inputs before building', () => {
    expect(() => buildStellarGovernanceActionTx(abi, opts, 'CreateHub', [1], salt)).toThrow()
    expect(() =>
      buildStellarGovernanceActionTx(
        abi,
        opts,
        'ForceSocializeBadDebt',
        ['18446744073709551616'],
        salt,
      ),
    ).toThrow()
    expect(() =>
      buildStellarGovernanceActionTx(
        abi,
        opts,
        'SetMinBorrowCollateralUsd',
        ['170141183460469231731687303715884105728'],
        salt,
      ),
    ).toThrow()
    expect(() =>
      buildStellarGovernanceActionTx(abi, opts, 'SetSwapAggregator', ['CWRONG'], salt),
    ).toThrow()
    expect(() => buildStellarGovernanceActionTx(abi, opts, 'CreateHub', [], 'aabb')).toThrow()
    const propose = buildStellarGovernanceActionTx(abi, opts, 'CreateHub', [], salt)
    const addSpoke = buildStellarGovernanceActionTx(abi, opts, 'AddSpoke', [], salt)
    expect(() =>
      verifyStellarGovernanceInvocation(addSpoke.xdr, opts.network, propose.invocation),
    ).toThrow('differs')
  })

  it('uses the deployed executor ABI and v2.1.0 ABI with unchanged scheduled arguments', () => {
    const legacy = identifyStellarGovernanceAbi({
      governance: '07b7befd9b5b57a78b7cba34a55c10572d55e86a2034d0d2f722c7ac8d4b4207',
      controller: '52ed959d53933c4616b927cea04acb2dddc9a7b159c394e926978655ff17fd9b',
      priceAggregator: '6c143e38a4f751331ba92f46c668f906940ca4717a3a0146ef13bb50166896a5',
    })
    if (!legacy) throw new Error('Deployment was not recognized')
    const scheduled = {
      targetAddress: controller,
      functionName: 'remove_spoke',
      argsXdr: [xdr.ScVal.scvU32(2).toXDR('base64')],
      salt,
      predecessor,
    }
    const release = buildStellarGovernanceExecuteOperationTx(
      abi,
      opts,
      'controller',
      scheduled,
    )
    const deployed = buildStellarGovernanceExecuteOperationTx(
      legacy,
      opts,
      'controller',
      scheduled,
    )
    expect(deployed.invocation.argsXdr).toEqual([
      xdr.ScVal.scvVoid().toXDR('base64'),
      ...release.invocation.argsXdr,
    ])
    expect(xdrVal(release.invocation.argsXdr[2]).vec()?.[0].toXDR('base64')).toBe(
      scheduled.argsXdr[0],
    )
    expect(() =>
      buildStellarGovernanceExecuteOperationTx(abi, opts, 'controller', {
        ...scheduled,
        argsXdr: [xdr.ScVal.scvI32(2).toXDR('base64')],
      }),
    ).toThrow()
    expect(identifyStellarGovernanceAction(undefined, 'upgrade')).toBeNull()
    expect(identifyStellarGovernanceAction('priceAggregator', 'upgrade')).toBe(
      'UpgradePriceAggregator',
    )
  })

  it('uses the v2.1.0 self and recovery entrypoints for Governance targets', () => {
    const self = buildStellarGovernanceExecuteOperationTx(abi, opts, 'governance', {
      targetAddress: governance,
      functionName: 'grant_role',
      argsXdr: [
        Address.fromString(caller).toScVal().toXDR('base64'),
        xdr.ScVal.scvSymbol('PROPOSER').toXDR('base64'),
      ],
      salt,
      predecessor,
    })
    expect(self.invocation.method).toBe('execute_self')
    expect(self.invocation.argsXdr).toHaveLength(2)
    expect(decodeStellarAdminOperation(abi, xdrVal(self.invocation.argsXdr[0]))).toEqual({
      tag: 'GrantGovRole',
      values: [{ account: caller, role: 'PROPOSER' }],
    })
    const recovery = buildStellarGovernanceExecuteOperationTx(abi, opts, 'governance', {
      targetAddress: governance,
      functionName: 'reset_cancellers',
      argsXdr: [xdr.ScVal.scvVec([Address.fromString(caller).toScVal()]).toXDR('base64')],
      salt,
      predecessor,
    })
    expect(recovery.invocation.method).toBe('execute_canceller_reset')
    expect(recovery.invocation.argsXdr).toHaveLength(2)
  })
})
