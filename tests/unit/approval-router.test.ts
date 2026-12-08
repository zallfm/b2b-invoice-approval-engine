import { describe, expect, it } from 'vitest';
import {
  resolveApprovalChain,
  resolveEscalationChain
} from '../../src/domain/approval-router.js';

const defaultThresholds = {
  l1MaxCents: 500_000,   // $5,000.00
  l2MaxCents: 2_500_000  // $25,000.00
};

describe('Multi-Level Approval Router', () => {
  describe('Default threshold boundary tests', () => {
    it('routes $4,999.99 (499999 cents) to FINANCE_L1 only', () => {
      expect(resolveApprovalChain(499_999, defaultThresholds)).toEqual(['FINANCE_L1']);
    });

    it('routes $5,000.00 (500000 cents) to FINANCE_L1 -> FINANCE_L2', () => {
      expect(resolveApprovalChain(500_000, defaultThresholds)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2'
      ]);
    });

    it('routes $25,000.00 (2500000 cents) to FINANCE_L1 -> FINANCE_L2', () => {
      expect(resolveApprovalChain(2_500_000, defaultThresholds)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2'
      ]);
    });

    it('routes $25,000.01 (2500001 cents) to FINANCE_L1 -> FINANCE_L2 -> CFO', () => {
      expect(resolveApprovalChain(2_500_001, defaultThresholds)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2',
        'CFO'
      ]);
    });
  });

  describe('Custom tenant thresholds', () => {
    it('respects stricter tenant-specific thresholds', () => {
      const strictPolicy = { l1MaxCents: 100_000, l2MaxCents: 1_000_000 };
      expect(resolveApprovalChain(99_999, strictPolicy)).toEqual(['FINANCE_L1']);
      expect(resolveApprovalChain(100_000, strictPolicy)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2'
      ]);
      expect(resolveApprovalChain(1_000_000, strictPolicy)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2'
      ]);
      expect(resolveApprovalChain(1_000_001, strictPolicy)).toEqual([
        'FINANCE_L1',
        'FINANCE_L2',
        'CFO'
      ]);
    });
  });

  describe('Escalation routing', () => {
    it('routes FINANCE_L1 escalation to FINANCE_L2 -> CFO', () => {
      expect(resolveEscalationChain('FINANCE_L1')).toEqual(['FINANCE_L2', 'CFO']);
    });

    it('routes FINANCE_L2 and CFO escalation directly to CFO', () => {
      expect(resolveEscalationChain('FINANCE_L2')).toEqual(['CFO']);
      expect(resolveEscalationChain('CFO')).toEqual(['CFO']);
    });
  });
});
