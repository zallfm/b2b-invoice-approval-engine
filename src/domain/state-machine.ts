import { resolveEscalationChain } from './approval-router.js';
import { conflictError, forbiddenError } from './errors.js';
import { ApprovalRole, isFinanceRole, Role } from './roles.js';

export { DomainActionError } from './errors.js';

export type InvoiceStatus =
  | 'SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'DISCREPANCY_HOLD'
  | 'ESCALATED'
  | 'APPROVED'
  | 'EXPORTED'
  | 'PAID'
  | 'REJECTED';

export type InvoiceAction = 'APPROVE' | 'REJECT' | 'ESCALATE' | 'REMATCH' | 'EXPORT' | 'MARK_PAID';

export interface ActionValidationInput {
  status: InvoiceStatus;
  currentApprovalLevel: ApprovalRole | null;
  action: InvoiceAction;
  actorRole: Role;
  hasNextApprovalStep?: boolean;
  rematchMatched?: boolean;
}

export interface ActionValidationResult {
  nextStatus: InvoiceStatus;
  escalationChain?: ApprovalRole[];
}

function validateLifecycleAction(
  status: InvoiceStatus,
  action: InvoiceAction,
  actorRole: Role,
  rematchMatched?: boolean
): ActionValidationResult | null {
  if (action === 'REMATCH') {
    if (actorRole !== 'SUBMITTER' && !isFinanceRole(actorRole)) {
      throw forbiddenError('FORBIDDEN_SOD', `${actorRole} cannot re-match invoices`);
    }
    if (status !== 'DISCREPANCY_HOLD') {
      throw conflictError(
        'INVALID_STATE_TRANSITION',
        `Only invoices on DISCREPANCY_HOLD can be re-matched (current: ${status})`
      );
    }
    return { nextStatus: rematchMatched ? 'PENDING_APPROVAL' : 'DISCREPANCY_HOLD' };
  }

  if (action === 'EXPORT') {
    if (!isFinanceRole(actorRole)) {
      throw forbiddenError('FORBIDDEN_SOD', `${actorRole} cannot export payment batches`);
    }
    if (status !== 'APPROVED') {
      throw conflictError(
        'INVALID_STATE_TRANSITION',
        `Only APPROVED invoices can be exported (current: ${status})`
      );
    }
    return { nextStatus: 'EXPORTED' };
  }

  if (action === 'MARK_PAID') {
    if (actorRole !== 'FINANCE_L2' && actorRole !== 'CFO') {
      throw forbiddenError('FORBIDDEN_SOD', `Only FINANCE_L2 or CFO can mark invoices paid`);
    }
    if (status !== 'EXPORTED') {
      throw conflictError(
        'INVALID_STATE_TRANSITION',
        `Only EXPORTED invoices can be marked paid (current: ${status})`
      );
    }
    return { nextStatus: 'PAID' };
  }

  return null;
}

export function validateInvoiceAction(input: ActionValidationInput): ActionValidationResult {
  const { status, currentApprovalLevel, action, actorRole, hasNextApprovalStep, rematchMatched } =
    input;

  if (status === 'PAID' || status === 'REJECTED') {
    throw conflictError(
      'INVALID_STATE_TRANSITION',
      `Invoice is in terminal state ${status} and cannot perform ${action}`
    );
  }

  const lifecycleResult = validateLifecycleAction(status, action, actorRole, rematchMatched);
  if (lifecycleResult) {
    return lifecycleResult;
  }

  if (!isFinanceRole(actorRole)) {
    throw forbiddenError(
      'FORBIDDEN_SOD',
      `${actorRole} cannot approve, reject, or escalate invoices (Segregation of Duties)`
    );
  }

  if (status === 'SUBMITTED' || status === 'APPROVED' || status === 'EXPORTED') {
    throw conflictError(
      'INVALID_STATE_TRANSITION',
      `Cannot perform ${action} while invoice is in ${status}`
    );
  }

  if (status === 'DISCREPANCY_HOLD') {
    if (action === 'APPROVE') {
      throw conflictError(
        'INVALID_STATE_TRANSITION',
        'Cannot approve an invoice on DISCREPANCY_HOLD directly; re-match, escalate, or reject instead'
      );
    }
    if (action === 'REJECT') {
      return { nextStatus: 'REJECTED' };
    }
    return { nextStatus: 'ESCALATED', escalationChain: resolveEscalationChain(actorRole) };
  }

  if (currentApprovalLevel && currentApprovalLevel !== actorRole) {
    throw forbiddenError(
      'FORBIDDEN_ROLE',
      `Invoice requires ${currentApprovalLevel} action; active role is ${actorRole}`
    );
  }

  if (action === 'REJECT') {
    return { nextStatus: 'REJECTED' };
  }
  if (action === 'ESCALATE') {
    return { nextStatus: 'ESCALATED', escalationChain: resolveEscalationChain(actorRole) };
  }
  return { nextStatus: hasNextApprovalStep ? status : 'APPROVED' };
}
