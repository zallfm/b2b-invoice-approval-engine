import { ApprovalRole, Role } from './roles.js';

export type { ApprovalRole, Role };

export interface ApprovalThresholds {
  l1MaxCents: number;
  l2MaxCents: number;
}

export function resolveApprovalChain(
  totalCents: number,
  policy: ApprovalThresholds
): ApprovalRole[] {
  if (totalCents < policy.l1MaxCents) {
    return ['FINANCE_L1'];
  }
  if (totalCents <= policy.l2MaxCents) {
    return ['FINANCE_L1', 'FINANCE_L2'];
  }
  return ['FINANCE_L1', 'FINANCE_L2', 'CFO'];
}

export function resolveEscalationChain(actorRole: ApprovalRole): ApprovalRole[] {
  switch (actorRole) {
    case 'FINANCE_L1':
      return ['FINANCE_L2', 'CFO'];
    case 'FINANCE_L2':
    case 'CFO':
      return ['CFO'];
  }
}
