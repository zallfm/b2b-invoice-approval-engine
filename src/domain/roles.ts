export const ROLES = [
  'TENANT_ADMIN',
  'SUBMITTER',
  'WAREHOUSE',
  'FINANCE_L1',
  'FINANCE_L2',
  'CFO'
] as const;

export type Role = (typeof ROLES)[number];
export type ApprovalRole = 'FINANCE_L1' | 'FINANCE_L2' | 'CFO';

export const FINANCE_ROLES: ReadonlySet<Role> = new Set<Role>([
  'FINANCE_L1',
  'FINANCE_L2',
  'CFO'
]);

export function isFinanceRole(role: Role): role is ApprovalRole {
  return FINANCE_ROLES.has(role);
}
