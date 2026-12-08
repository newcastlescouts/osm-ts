import { OsmValidationError } from '../errors.js';
import type {
  CashbookTransaction,
  CashbookTransactionInput,
  Envelope,
  FinancialYear,
  Id,
  ItemStore,
  Paging,
} from '../types.js';
import { Resource, items, seg } from './base.js';

const ACCOUNTING = '/v3/finances/accounting';

/** Accounting. All amounts are integer pence (`9706` = £97.06). */
export class FinanceResource extends Resource {
  financialYears(sectionId: Id, signal?: AbortSignal): Promise<Envelope<FinancialYear[]>> {
    return this.http.get(`${ACCOUNTING}/financial_year/section/${seg(sectionId)}`, undefined, signal);
  }

  transactions(financialYearId: Id, paging: Paging = {}, signal?: AbortSignal): Promise<Envelope<CashbookTransaction[]>> {
    return this.http.get(
      `${ACCOUNTING}/financial_year/cashbook/transactions/year/${seg(financialYearId)}`,
      { page: paging.page, per_page: paging.perPage },
      signal,
    );
  }

  async createTransaction(sectionId: Id, input: CashbookTransactionInput): Promise<Envelope<unknown>> {
    return this.http.post(
      `${ACCOUNTING}/financial_year/cashbook/transactions/section/${seg(sectionId)}`,
      undefined,
      transactionForm(input),
    );
  }

  /** Replace a transaction. Include each existing split's `id` to keep it. */
  async updateTransaction(transactionId: Id, input: CashbookTransactionInput): Promise<Envelope<unknown>> {
    return this.http.post(
      `${ACCOUNTING}/financial_year/cashbook/transactions/${seg(transactionId)}`,
      undefined,
      transactionForm(input),
    );
  }

  budgets(financialYearId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`${ACCOUNTING}/financial_year/budgets/year/${seg(financialYearId)}`, undefined, signal);
  }

  annualReport(financialYearId: Id, options: { compareWith?: Id; signal?: AbortSignal } = {}): Promise<Envelope<unknown>> {
    return this.http.get(
      `${ACCOUNTING}/financial_year/annual_report/${seg(financialYearId)}`,
      { other_financial_year_id: options.compareWith },
      options.signal,
    );
  }

  /** Monthly income/expense overview. */
  overview(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`${ACCOUNTING}/reports/overview/${seg(sectionId)}`, undefined, signal);
  }

  bankAccounts(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(`${ACCOUNTING}/bank_accounts/section/${seg(sectionId)}`, undefined, signal);
  }

  /** Imported bank statement lines. */
  bankTransactions(
    bankAccountId: Id,
    options: Paging & { mode?: string; expenseCardholderId?: Id; signal?: AbortSignal } = {},
  ): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(
      `${ACCOUNTING}/bank_accounts/${seg(bankAccountId)}/transactions`,
      {
        mode: options.mode,
        expense_cardholder_id: options.expenseCardholderId,
        page: options.page,
        per_page: options.perPage,
      },
      options.signal,
    );
  }

  categories(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(`${ACCOUNTING}/categories/section/${seg(sectionId)}`, undefined, signal);
  }

  /** Tracked items (e.g. events, camps) that transactions can be allocated to. */
  items(sectionId: Id, options: { financialYearId?: Id; signal?: AbortSignal } = {}): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(
      `${ACCOUNTING}/items/section/${seg(sectionId)}`,
      { financial_year_id: options.financialYearId },
      options.signal,
    );
  }

  /** Cashbook lines linked to an event. */
  eventLines(eventId: Id, paging: Paging = {}, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(
      `${ACCOUNTING}/items/links/event/${seg(eventId)}`,
      { page: paging.page, per_page: paging.perPage },
      signal,
    );
  }

  async invoices(sectionId: Id, termId: Id, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<ItemStore<Record<string, unknown>>>(
      '/ext/finances/invoices/summary/',
      { action: 'getInvoiceSummary', sectionid: sectionId, termid: termId },
      signal,
    );
    return items(res);
  }

  /** OSM's suggested category for an imported bank line, and the next line to process. */
  guessCategory(bankAccountTransactionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(
      `${ACCOUNTING}/bank_account_transactions/${seg(bankAccountTransactionId)}/guess_category`,
      undefined,
      signal,
    );
  }

  /** People registered against an expense-card account. Contains adult volunteers' personal data. */
  trustees(bankAccountId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(`${ACCOUNTING}/bank_accounts/${seg(bankAccountId)}/trustees`, undefined, signal);
  }

  /** Accounts that already exist elsewhere in the group, split into `expense` and `standard`. */
  existingGroupAccounts(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`${ACCOUNTING}/${seg(sectionId)}/existing_group_accounts`, undefined, signal);
  }

  /** Comment thread on the section's accounts. */
  comments(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown[]>> {
    return this.http.get(`/v3/comments/accounting/${seg(sectionId)}/list`, { section_id: sectionId }, signal);
  }

  /** Expense cardholders with limits (pence), cards and allowed categories. */
  expenseCardholders(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(`${ACCOUNTING}/expense_cardholders/section/${seg(sectionId)}`, undefined, signal);
  }

  /** Online Payments schemes and subscription details. */
  onlinePaymentSchemes(sectionId: Id, signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.http.get('/ext/finances/onlinepayments/', { action: 'getSchemes', sectionid: sectionId }, signal);
  }

  /** Payment-provider merchant accounts linked to the section. */
  onlinePaymentMerchants(sectionId: Id, signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.http.get('/ext/finances/onlinepayments/merchants/', { action: 'getSummary', sectionid: sectionId }, signal);
  }
}

function transactionForm(input: CashbookTransactionInput) {
  if (!Number.isInteger(input.amount)) throw new OsmValidationError('amount must be integer pence');
  const total = input.categories.reduce((sum, c) => sum + c.amount, 0);
  if (input.categories.some((c) => !Number.isInteger(c.amount))) {
    throw new OsmValidationError('category amounts must be integer pence');
  }
  if (total !== input.amount) {
    throw new OsmValidationError(`category amounts total ${total}p but amount is ${input.amount}p`);
  }
  return {
    description: input.description,
    type: input.type,
    date: input.date,
    amount: input.amount,
    categories: JSON.stringify(input.categories),
    attachments_id: input.attachmentsId,
    bank_account_transaction_id: input.bankAccountTransactionId,
  };
}
