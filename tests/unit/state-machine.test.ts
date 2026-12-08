import { describe, expect, it } from 'vitest';
import {
  DomainActionError,
  validateInvoiceAction
} from '../../src/domain/state-machine.js';

describe('Invoice State Machine & Segregation of Duties (v2.0)', () => {
  describe('Segregation of Duties (SoD) across 6 roles', () => {
    it('blocks SUBMITTER, WAREHOUSE, and TENANT_ADMIN from approving, rejecting, escalating, exporting, or marking paid', () => {
      const nonFinanceRoles = ['SUBMITTER', 'WAREHOUSE', 'TENANT_ADMIN'] as const;
      const nonTerminalStatuses = ['SUBMITTED', 'PENDING_APPROVAL', 'DISCREPANCY_HOLD', 'ESCALATED'] as const;
      const financeActions = ['APPROVE', 'REJECT', 'ESCALATE'] as const;

      for (const role of nonFinanceRoles) {
        for (const status of nonTerminalStatuses) {
          for (const action of financeActions) {
            try {
              validateInvoiceAction({
                status,
                currentApprovalLevel: 'FINANCE_L1',
                action,
                actorRole: role
              });
              expect.fail(`Expected FORBIDDEN_SOD for ${role} ${action} on ${status}`);
            } catch (err) {
              expect(err).toBeInstanceOf(DomainActionError);
              expect((err as DomainActionError).statusCode).toBe(403);
              expect((err as DomainActionError).code).toBe('FORBIDDEN_SOD');
            }
          }
        }

        try {
          validateInvoiceAction({
            status: 'APPROVED',
            currentApprovalLevel: null,
            action: 'EXPORT',
            actorRole: role
          });
          expect.fail(`Expected FORBIDDEN_SOD for ${role} EXPORT`);
        } catch (err) {
          expect((err as DomainActionError).statusCode).toBe(403);
          expect((err as DomainActionError).code).toBe('FORBIDDEN_SOD');
        }

        try {
          validateInvoiceAction({
            status: 'EXPORTED',
            currentApprovalLevel: null,
            action: 'MARK_PAID',
            actorRole: role
          });
          expect.fail(`Expected FORBIDDEN_SOD for ${role} MARK_PAID`);
        } catch (err) {
          expect((err as DomainActionError).statusCode).toBe(403);
          expect((err as DomainActionError).code).toBe('FORBIDDEN_SOD');
        }
      }
    });

    it('blocks WAREHOUSE and TENANT_ADMIN from calling REMATCH, while allowing SUBMITTER and finance roles', () => {
      for (const blocked of ['WAREHOUSE', 'TENANT_ADMIN'] as const) {
        try {
          validateInvoiceAction({
            status: 'DISCREPANCY_HOLD',
            currentApprovalLevel: null,
            action: 'REMATCH',
            actorRole: blocked,
            rematchMatched: true
          });
          expect.fail(`Expected FORBIDDEN_SOD for ${blocked} REMATCH`);
        } catch (err) {
          expect((err as DomainActionError).statusCode).toBe(403);
          expect((err as DomainActionError).code).toBe('FORBIDDEN_SOD');
        }
      }

      for (const allowed of ['SUBMITTER', 'FINANCE_L1', 'FINANCE_L2', 'CFO'] as const) {
        expect(
          validateInvoiceAction({
            status: 'DISCREPANCY_HOLD',
            currentApprovalLevel: null,
            action: 'REMATCH',
            actorRole: allowed,
            rematchMatched: true
          })
        ).toEqual({ nextStatus: 'PENDING_APPROVAL' });
      }
    });
  });

  describe('Legal transitions', () => {
    it('advances PENDING_APPROVAL -> PENDING_APPROVAL when steps remain, and -> APPROVED on final step', () => {
      expect(
        validateInvoiceAction({
          status: 'PENDING_APPROVAL',
          currentApprovalLevel: 'FINANCE_L1',
          action: 'APPROVE',
          actorRole: 'FINANCE_L1',
          hasNextApprovalStep: true
        })
      ).toEqual({ nextStatus: 'PENDING_APPROVAL' });

      expect(
        validateInvoiceAction({
          status: 'PENDING_APPROVAL',
          currentApprovalLevel: 'FINANCE_L2',
          action: 'APPROVE',
          actorRole: 'FINANCE_L2',
          hasNextApprovalStep: false
        })
      ).toEqual({ nextStatus: 'APPROVED' });
    });

    it('handles DISCREPANCY_HOLD -> REMATCH (promoted vs still hold), ESCALATED, and REJECTED', () => {
      expect(
        validateInvoiceAction({
          status: 'DISCREPANCY_HOLD',
          currentApprovalLevel: null,
          action: 'REMATCH',
          actorRole: 'SUBMITTER',
          rematchMatched: true
        })
      ).toEqual({ nextStatus: 'PENDING_APPROVAL' });

      expect(
        validateInvoiceAction({
          status: 'DISCREPANCY_HOLD',
          currentApprovalLevel: null,
          action: 'REMATCH',
          actorRole: 'SUBMITTER',
          rematchMatched: false
        })
      ).toEqual({ nextStatus: 'DISCREPANCY_HOLD' });

      expect(
        validateInvoiceAction({
          status: 'DISCREPANCY_HOLD',
          currentApprovalLevel: null,
          action: 'ESCALATE',
          actorRole: 'FINANCE_L1'
        })
      ).toEqual({ nextStatus: 'ESCALATED', escalationChain: ['FINANCE_L2', 'CFO'] });

      expect(
        validateInvoiceAction({
          status: 'DISCREPANCY_HOLD',
          currentApprovalLevel: null,
          action: 'REJECT',
          actorRole: 'CFO'
        })
      ).toEqual({ nextStatus: 'REJECTED' });
    });

    it('handles APPROVED -> EXPORT -> EXPORTED -> MARK_PAID -> PAID', () => {
      for (const role of ['FINANCE_L1', 'FINANCE_L2', 'CFO'] as const) {
        expect(
          validateInvoiceAction({
            status: 'APPROVED',
            currentApprovalLevel: null,
            action: 'EXPORT',
            actorRole: role
          })
        ).toEqual({ nextStatus: 'EXPORTED' });
      }

      // FINANCE_L1 cannot mark paid; FINANCE_L2 and CFO can
      try {
        validateInvoiceAction({
          status: 'EXPORTED',
          currentApprovalLevel: null,
          action: 'MARK_PAID',
          actorRole: 'FINANCE_L1'
        });
        expect.fail('Expected FINANCE_L1 MARK_PAID to fail');
      } catch (err) {
        expect((err as DomainActionError).statusCode).toBe(403);
        expect((err as DomainActionError).code).toBe('FORBIDDEN_SOD');
      }

      for (const role of ['FINANCE_L2', 'CFO'] as const) {
        expect(
          validateInvoiceAction({
            status: 'EXPORTED',
            currentApprovalLevel: null,
            action: 'MARK_PAID',
            actorRole: role
          })
        ).toEqual({ nextStatus: 'PAID' });
      }
    });

    it('allows sequential approval through ESCALATED state to APPROVED', () => {
      expect(
        validateInvoiceAction({
          status: 'ESCALATED',
          currentApprovalLevel: 'FINANCE_L2',
          action: 'APPROVE',
          actorRole: 'FINANCE_L2',
          hasNextApprovalStep: true
        })
      ).toEqual({ nextStatus: 'ESCALATED' });

      expect(
        validateInvoiceAction({
          status: 'ESCALATED',
          currentApprovalLevel: 'CFO',
          action: 'APPROVE',
          actorRole: 'CFO',
          hasNextApprovalStep: false
        })
      ).toEqual({ nextStatus: 'APPROVED' });
    });
  });

  describe('Illegal transitions & terminal states', () => {
    it('treats PAID and REJECTED as terminal states for all actions', () => {
      const actions = ['APPROVE', 'REJECT', 'ESCALATE', 'REMATCH', 'EXPORT', 'MARK_PAID'] as const;
      for (const terminal of ['PAID', 'REJECTED'] as const) {
        for (const action of actions) {
          try {
            validateInvoiceAction({
              status: terminal,
              currentApprovalLevel: null,
              action,
              actorRole: 'CFO'
            });
            expect.fail(`Expected 409 for ${terminal} -> ${action}`);
          } catch (err) {
            expect(err).toBeInstanceOf(DomainActionError);
            expect((err as DomainActionError).statusCode).toBe(409);
            expect((err as DomainActionError).code).toBe('INVALID_STATE_TRANSITION');
          }
        }
      }
    });

    it('blocks illegal actions on APPROVED, EXPORTED, DISCREPANCY_HOLD, and SUBMITTED', () => {
      const invalidCases = [
        { status: 'APPROVED', action: 'APPROVE', actorRole: 'CFO' },
        { status: 'APPROVED', action: 'REJECT', actorRole: 'CFO' },
        { status: 'APPROVED', action: 'MARK_PAID', actorRole: 'CFO' },
        { status: 'APPROVED', action: 'REMATCH', actorRole: 'CFO' },
        { status: 'EXPORTED', action: 'APPROVE', actorRole: 'CFO' },
        { status: 'EXPORTED', action: 'REJECT', actorRole: 'CFO' },
        { status: 'EXPORTED', action: 'EXPORT', actorRole: 'CFO' },
        { status: 'DISCREPANCY_HOLD', action: 'APPROVE', actorRole: 'CFO' },
        { status: 'DISCREPANCY_HOLD', action: 'EXPORT', actorRole: 'CFO' },
        { status: 'SUBMITTED', action: 'APPROVE', actorRole: 'FINANCE_L1' },
        { status: 'PENDING_APPROVAL', action: 'REMATCH', actorRole: 'SUBMITTER' }
      ] as const;

      for (const testCase of invalidCases) {
        try {
          validateInvoiceAction({
            status: testCase.status,
            currentApprovalLevel: null,
            action: testCase.action,
            actorRole: testCase.actorRole
          });
          expect.fail(`Expected 409 for ${testCase.status} -> ${testCase.action}`);
        } catch (err) {
          expect(err).toBeInstanceOf(DomainActionError);
          expect((err as DomainActionError).statusCode).toBe(409);
          expect((err as DomainActionError).code).toBe('INVALID_STATE_TRANSITION');
        }
      }
    });
  });

  describe('Sequential role enforcement', () => {
    it('prevents out-of-order approval actions across L1, L2, and CFO', () => {
      for (const [level, actor] of [
        ['FINANCE_L2', 'FINANCE_L1'],
        ['CFO', 'FINANCE_L2'],
        ['CFO', 'FINANCE_L1'],
        ['FINANCE_L1', 'FINANCE_L2'],
        ['FINANCE_L1', 'CFO']
      ] as const) {
        try {
          validateInvoiceAction({
            status: 'PENDING_APPROVAL',
            currentApprovalLevel: level,
            action: 'APPROVE',
            actorRole: actor
          });
          expect.fail(`Expected FORBIDDEN_ROLE for level=${level} actor=${actor}`);
        } catch (err) {
          expect(err).toBeInstanceOf(DomainActionError);
          expect((err as DomainActionError).statusCode).toBe(403);
          expect((err as DomainActionError).code).toBe('FORBIDDEN_ROLE');
        }
      }
    });
  });
});
