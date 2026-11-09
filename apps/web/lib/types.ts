import type { components } from '@kitchen-table/api-client';

type S = components['schemas'];

export type Account = S['Account'];
export type Category = S['Category'];
export type Currency = S['Currency'];
export type Transaction = S['Transaction'];
export type TransactionInput = S['TransactionInput'];
export type TransactionType = Transaction['type'];
export type Scope = 'this' | 'future' | 'all';
export type Frequency = NonNullable<TransactionInput['repeat']>['frequency'];
export type Settings = S['Settings'];
export type Budget = S['Budget'];
export type BudgetStatus = S['BudgetStatus'];
export type Balances = S['Balances'];
export type Calendar = S['Calendar'];
export type Statistics = S['Statistics'];
export type User = S['User'];
export type Invite = S['Invite'];
export type ApiKey = S['ApiKey'];
export type Amount = S['Amount'];
export type Owner = S['Owner'];
export type Group = S['Group'];
export type GroupMember = S['GroupMember'];
export type GroupInvite = S['GroupInvite'];
export type CreatedGroupInvite = S['CreatedGroupInvite'];
export type UserRef = S['UserRef'];
export type ImportReport = S['ImportReport'];

/** Who owns a row: a user or a group. */
export interface OwnerRef {
  ownerType: 'user' | 'group';
  ownerId: string;
}
