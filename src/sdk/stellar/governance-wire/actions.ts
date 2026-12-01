import { xdr } from '@stellar/stellar-sdk'
import { z } from 'zod'
import { xdrField, xdrType } from '../xdr-compat'

import {
  decodeGovernanceArgs,
  decodeGovernanceValue,
  getStellarGovernanceSpec,
  readSpecField,
  type StellarGovernanceContract,
  type StellarGovernanceDeploymentAbi,
  type StellarGovernanceField,
} from './abi'

// rs-lending-xlm v2.1.0 contracts/governance/src/op.rs owns resolution of
// AdminOperation into a scheduled target, function and delay tier.
const actions = {
  SetSwapAggregator: {
    target: 'controller',
    method: 'set_swap_aggregator',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  SetPriceAggregator: {
    target: 'governance',
    method: 'set_price_aggregator',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  SetAccumulator: {
    target: 'controller',
    method: 'set_accumulator',
    group: 'protocol',
    delay: 'standard',
    owner: true,
  },
  SetPositionLimits: {
    target: 'controller',
    method: 'set_position_limits',
    group: 'protocol',
    delay: 'standard',
  },
  SetMinBorrowCollateralUsd: {
    target: 'controller',
    method: 'set_min_borrow_collateral_usd',
    group: 'protocol',
    delay: 'standard',
  },
  CreateHub: { target: 'controller', method: 'create_hub', group: 'hubs', delay: 'standard' },
  AddSpoke: { target: 'controller', method: 'add_spoke', group: 'spokes', delay: 'standard' },
  RemoveSpoke: {
    target: 'controller',
    method: 'remove_spoke',
    group: 'spokes',
    delay: 'standard',
  },
  AddAssetToSpoke: {
    target: 'controller',
    method: 'add_asset_to_spoke',
    group: 'spokes',
    delay: 'standard',
  },
  EditAssetInSpoke: {
    target: 'controller',
    method: 'edit_asset_in_spoke',
    group: 'spokes',
    delay: 'standard',
  },
  RemoveAssetFromSpoke: {
    target: 'controller',
    method: 'remove_asset_from_spoke',
    group: 'spokes',
    delay: 'standard',
  },
  ApproveBlendPool: {
    target: 'controller',
    method: 'approve_blend_pool',
    group: 'protocol',
    delay: 'standard',
    owner: true,
  },
  RevokeBlendPool: {
    target: 'controller',
    method: 'revoke_blend_pool',
    group: 'protocol',
    delay: 'standard',
  },
  CreateLiquidityPool: {
    target: 'controller',
    method: 'create_liquidity_pool',
    group: 'hubs',
    delay: 'standard',
  },
  UpgradeLiquidityPoolParams: {
    target: 'controller',
    method: 'upgrade_liquidity_pool_params',
    group: 'hubs',
    delay: 'standard',
  },
  DeployPool: {
    target: 'controller',
    method: 'deploy_pool',
    group: 'hubs',
    delay: 'standard',
  },
  DeployPositionNft: {
    target: 'controller',
    method: 'deploy_position_nft',
    group: 'protocol',
    delay: 'standard',
  },
  UpgradePool: {
    target: 'controller',
    method: 'upgrade_pool',
    group: 'hubs',
    delay: 'sensitive',
    owner: true,
  },
  UpgradePositionNft: {
    target: 'controller',
    method: 'upgrade_position_nft',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  UpgradePriceAggregator: {
    target: 'priceAggregator',
    method: 'upgrade',
    group: 'assets',
    delay: 'sensitive',
    owner: true,
  },
  SetPositionManager: {
    target: 'controller',
    method: 'set_position_manager',
    group: 'protocol',
    delay: 'sensitive',
    owner: 'when-active',
  },
  UpgradeController: {
    target: 'controller',
    method: 'upgrade',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  MigrateController: {
    target: 'controller',
    method: 'migrate',
    group: 'protocol',
    delay: 'standard',
    owner: true,
  },
  TransferCtrlOwnership: {
    target: 'controller',
    method: 'transfer_ownership',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  EditOracleTolerance: {
    target: 'priceAggregator',
    method: 'set_tolerance',
    group: 'assets',
    delay: 'standard',
    owner: true,
  },
  SetSpokeLiquidationCurve: {
    target: 'controller',
    method: 'set_spoke_liquidation_curve',
    group: 'spokes',
    delay: 'standard',
  },
  ForceSocializeBadDebt: {
    target: 'controller',
    method: 'force_socialize_bad_debt',
    group: 'protocol',
    delay: 'sensitive',
  },
  Unpause: { target: 'controller', method: 'unpause', group: 'protocol', delay: 'standard' },
  UpgradeGov: {
    target: 'governance',
    method: 'upgrade',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  UpdateGovDelay: {
    target: 'governance',
    method: 'update_delay',
    group: 'protocol',
    delay: 'standard',
    owner: true,
  },
  GrantGovRole: {
    target: 'governance',
    method: 'grant_role',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
    fields: ['account', 'role'],
  },
  RevokeGovRole: {
    target: 'governance',
    method: 'revoke_role',
    group: 'protocol',
    delay: 'sensitive',
    fields: ['account', 'role'],
  },
  TransferGovOwnership: {
    target: 'governance',
    method: 'transfer_ownership',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
    fields: ['new_owner', 'live_until_ledger'],
  },
  ConfigureAssetOracle: {
    target: 'priceAggregator',
    method: 'set_oracle',
    group: 'assets',
    delay: 'standard',
    owner: true,
  },
  RelaxSpokeAssetFlags: {
    target: 'controller',
    method: 'relax_spoke_asset_flags',
    group: 'spokes',
    delay: 'standard',
  },
  UpgradeCurator: {
    target: 'curator',
    method: 'upgrade',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  SuspendCuratorRegistrar: {
    target: 'curator',
    method: 'set_registrar_suspended',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  ReassignCuratorHub: {
    target: 'curator',
    method: 'reassign_hub',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  ReassignCuratorSpoke: {
    target: 'curator',
    method: 'reassign_spoke',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  SetCuratorRegistrarAdmin: {
    target: 'curator',
    method: 'force_set_admin',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
  RegisterCuratorRegistrar: {
    target: 'curator',
    method: 'register_registrar',
    group: 'protocol',
    delay: 'sensitive',
    owner: true,
  },
} satisfies Record<string, GovernanceActionMetadata>

export type StellarGovernanceAction = keyof typeof actions
export type StellarGovernanceActionGroup = 'protocol' | 'hubs' | 'spokes' | 'assets'

interface GovernanceActionMetadata {
  target: StellarGovernanceContract
  method: string
  group: StellarGovernanceActionGroup
  delay: 'standard' | 'sensitive'
  owner?: true | 'when-active'
  fields?: string[]
}

export interface StellarGovernanceActionDefinition extends GovernanceActionMetadata {
  id: StellarGovernanceAction
  arguments: StellarGovernanceField[]
}

const actionMap: Readonly<Record<string, GovernanceActionMetadata | undefined>> = actions

export function listStellarGovernanceActions(
  abi: StellarGovernanceDeploymentAbi,
): StellarGovernanceActionDefinition[] {
  const spec = getStellarGovernanceSpec(abi, 'governance')
  const union = xdrField(spec.findEntry('AdminOperation'), 'udtUnionV0')
  return xdrField(union, 'cases').map((entry) => {
    const tuple =
      xdrType(entry) === 'scSpecUdtUnionCaseTupleV0' ? xdrField(entry, 'tupleCase') : undefined
    const id = xdrField(tuple ?? xdrField(entry, 'voidCase'), 'name').toString()
    if (!isStellarGovernanceAction(id)) throw new Error(`Unknown AdminOperation variant ${id}`)
    const types = tuple ? xdrField(tuple, 'type') : []
    return { id, ...actions[id], arguments: types.map((type) => readSpecField(spec, type)) }
  })
}

function isStellarGovernanceAction(id: string): id is StellarGovernanceAction {
  return Object.prototype.hasOwnProperty.call(actions, id)
}

export function getStellarGovernanceActionTarget(
  action: StellarGovernanceAction | 'CancellerReset',
): StellarGovernanceContract {
  return action === 'CancellerReset' ? 'governance' : actions[action].target
}

export function identifyStellarGovernanceAction(
  target: StellarGovernanceContract | undefined,
  method: string,
): StellarGovernanceAction | 'CancellerReset' | null {
  if (target === 'governance' && method === 'reset_cancellers') return 'CancellerReset'
  const matches = Object.keys(actions)
    .filter(isStellarGovernanceAction)
    .filter((id) => {
      const action = actions[id]
      return action.method === method && (target === undefined || action.target === target)
    })
  return matches.length === 1 ? matches[0] : null
}

export const stellarScheduledOperationSchema = z.object({
  targetAddress: z.string(),
  functionName: z.string(),
  argsXdr: z.array(z.string()),
  salt: z.string(),
  predecessor: z.string(),
})

export type StellarScheduledOperation = z.infer<typeof stellarScheduledOperationSchema>

export const readScheduledArgs = (argsXdr: string[]): xdr.ScVal[] =>
  argsXdr.map((value) => {
    const arg = xdr.ScVal.fromXDR(value, 'base64')
    if (arg.toXDR('base64') !== value) throw new Error('Invalid scheduled argument XDR')
    return arg
  })

export function wrapSelfOperation(
  action: StellarGovernanceAction,
  args: xdr.ScVal[],
): xdr.ScVal {
  const fields = actionMap[action]?.fields
  if (fields && args.length !== fields.length)
    throw new Error(`Wrong argument count for ${action}`)
  const values = fields
    ? [
        xdr.ScVal.scvMap(
          fields
            .map(
              (name, index) =>
                new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: args[index] }),
            )
            .sort((a, b) =>
              xdrField(xdrField(a, 'key'), 'sym')
                .toString()
                .localeCompare(xdrField(xdrField(b, 'key'), 'sym').toString(), 'en'),
            ),
        ),
      ]
    : args
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(action), ...values])
}

export function decodeStellarAdminOperation(
  abi: StellarGovernanceDeploymentAbi,
  operation: xdr.ScVal,
): unknown {
  const spec = getStellarGovernanceSpec(abi, 'governance')
  return decodeGovernanceValue(
    spec,
    xdrField(xdrField(spec.getFunc('propose'), 'inputs')[1], 'type'),
    operation,
  )
}

export function decodeStellarScheduledOperation(
  abi: StellarGovernanceDeploymentAbi,
  target: StellarGovernanceContract | undefined,
  operation: Pick<StellarScheduledOperation, 'functionName' | 'argsXdr'>,
): { action: StellarGovernanceAction | 'CancellerReset'; values: unknown } | null {
  const { functionName, argsXdr } = operation
  const action = identifyStellarGovernanceAction(target, functionName)
  if (!action) return null

  const args = readScheduledArgs(argsXdr)
  if (action === 'CancellerReset') {
    const spec = getStellarGovernanceSpec(abi, 'governance')
    const type = xdrField(
      xdrField(spec.getFunc('propose_canceller_reset'), 'inputs')[0],
      'type',
    )
    if (args.length !== 1) throw new Error('Invalid scheduled canceller reset')
    return { action, values: { new_cancellers: decodeGovernanceValue(spec, type, args[0]) } }
  }
  if (actions[action].target === 'governance') {
    return {
      action,
      values: decodeStellarAdminOperation(abi, wrapSelfOperation(action, args)),
    }
  }

  const spec = getStellarGovernanceSpec(abi, actions[action].target)
  return { action, values: decodeGovernanceArgs(spec, functionName, args) }
}
