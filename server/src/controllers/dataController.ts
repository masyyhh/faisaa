import type { Request, Response, NextFunction } from 'express';
import prisma from '../prisma/client.js';
import { DEFAULT_USD_TO_MVR_RATE } from '../utils/currency.js';

export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';
export type RecurringFrequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export type BillStatus = 'UPCOMING' | 'PAID' | 'OVERDUE' | 'CANCELLED';

export async function exportCSV(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const transactions = await prisma.transaction.findMany({
      where: { userId },
      orderBy: { date: 'desc' },
      include: {
        account: true,
        category: true,
        transactionTags: { include: { tag: true } },
      },
    });

    const headers = [
      'Date',
      'Type',
      'Payee',
      'Amount',
      'Currency',
      'Account',
      'Category',
      'Description',
      'Notes',
      'Tags',
      'Recurring',
    ];

    const escapeCSV = (val: unknown, isNumeric = false) => {
      if (val === null || val === undefined) return '';
      let str = String(val).replace(/"/g, '""');
      if (!isNumeric && /^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      return str.includes(',') || str.includes('"') || str.includes('\n') ? `"${str}"` : str;
    };

    const rows = transactions.map((t) => [
      new Date(t.date).toISOString().split('T')[0],
      t.type,
      t.payee,
      t.amount.toFixed(2),
      t.currency || t.account?.currency || 'MVR',
      t.account?.name || '',
      t.category?.name || '',
      t.description || '',
      t.notes || '',
      (t.transactionTags || []).map((tt) => tt?.tag?.name).filter(Boolean).join(';'),
      t.isRecurring ? 'Yes' : 'No',
    ]);

    const csvString = [headers.join(','), ...rows.map((r) => r.map((c) => escapeCSV(c)).join(','))].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="faisaa-transactions.csv"');
    res.send(csvString);
  } catch (err) {
    next(err);
  }
}

export async function exportJSONBackup(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;

    const [
      accounts,
      categories,
      transactions,
      budgets,
      goals,
      bills,
      recurring,
      tags,
      loans,
      loanPayments,
      currencyExchanges,
      exchangeRateHistory,
      shoppingLists,
    ] = await Promise.all([
      prisma.account.findMany({ where: { userId } }),
      prisma.category.findMany({ where: { userId } }),
      prisma.transaction.findMany({
        where: { userId },
        include: { transactionTags: { include: { tag: true } } },
      }),
      prisma.budget.findMany({ where: { userId } }),
      prisma.savingsGoal.findMany({ where: { userId } }),
      prisma.bill.findMany({ where: { userId } }),
      prisma.recurringTransaction.findMany({ where: { userId } }),
      prisma.tag.findMany({ where: { userId } }),
      prisma.loan.findMany({ where: { userId } }),
      prisma.loanPayment.findMany({ where: { userId } }),
      prisma.currencyExchange.findMany({ where: { userId } }),
      prisma.exchangeRateHistory.findMany({ where: { userId } }),
      prisma.shoppingList.findMany({ where: { userId }, include: { items: true } }),
    ]);

    const payload = {
      app: 'Faisaa Personal Finance Tracker',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      user: {
        firstName: req.user!.firstName,
        lastName: req.user!.lastName,
        email: req.user!.email,
        currency: req.user!.currency,
      },
      data: {
        accounts,
        categories,
        transactions,
        budgets,
        goals,
        bills,
        recurring,
        tags,
        loans,
        loanPayments,
        currencyExchanges,
        exchangeRateHistory,
        shoppingLists,
      },
    };

    res.json({
      success: true,
      backup: payload,
    });
  } catch (err) {
    next(err);
  }
}

export async function importCSVTransactions(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user?.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const { rows, defaultAccountId } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid rows provided for import.',
      });
    }

    if (rows.length > 2500) {
      return res.status(400).json({
        success: false,
        message: 'CSV import is limited to 2,500 rows per batch for security.',
      });
    }

    const [accounts, categories] = await Promise.all([
      prisma.account.findMany({ where: { userId } }),
      prisma.category.findMany({ where: { userId } }),
    ]);

    const fallbackAccount =
      accounts.find((a) => a.id === defaultAccountId) ||
      accounts.find((a) => a.isDefault && a.isActive) ||
      accounts.find((a) => a.isDefault) ||
      accounts.find((a) => a.isActive) ||
      accounts[0];

    if (!fallbackAccount) {
      return res.status(400).json({
        success: false,
        message: 'Please create at least one account before importing transactions.',
      });
    }

    let importedCount = 0;

    await prisma.$transaction(async (tx) => {
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;

        // Skip opening balance rows (e.g. MIB **B/F Balance)
        const rawTypeStr = String(row.type || row.Type || row['TRANSACTION TYPE'] || row['Transaction Type'] || '').trim();
        if (/b\/f balance|opening balance|^\*\*/i.test(rawTypeStr)) {
          continue;
        }

        // Amount & Type parsing (support standard, BML Debit/Credit, and MIB signed Amount)
        let amount = 0;
        let type: TransactionType = 'EXPENSE';

        if (row['Debit Amount'] !== undefined || row['Credit Amount'] !== undefined) {
          const debit = parseFloat(String(row['Debit Amount'] || 0).replace(/["',$\s]/g, ''));
          const credit = parseFloat(String(row['Credit Amount'] || 0).replace(/["',$\s]/g, ''));
          if (debit > 0) {
            amount = debit;
            type = 'EXPENSE';
          } else if (credit > 0) {
            amount = credit;
            type = 'INCOME';
          }
        } else if (row['AMOUNT'] !== undefined && row.amount === undefined && row.Amount === undefined) {
          const rawMibAmt = parseFloat(String(row['AMOUNT']).replace(/["',$\s]/g, ''));
          if (rawMibAmt < 0) {
            amount = Math.abs(rawMibAmt);
            type = 'EXPENSE';
          } else if (rawMibAmt > 0) {
            amount = rawMibAmt;
            type = 'INCOME';
          }
        } else {
          const rawAmount = parseFloat(String(row.amount || row.Amount || 0).replace(/["',$\s]/g, ''));
          amount = Math.abs(rawAmount);
          const rawType = String(row.type || row.Type || 'EXPENSE').toUpperCase();
          type = ['INCOME', 'EXPENSE', 'TRANSFER'].includes(rawType)
            ? (rawType as TransactionType)
            : 'EXPENSE';
        }

        // Enforce finite numeric bounds: ignore NaN, Infinity, zero or unrealistically large amounts
        if (!Number.isFinite(amount) || isNaN(amount) || amount <= 0 || amount > 100_000_000) {
          continue;
        }

        const payee = String(
          row.payee ||
          row.Payee ||
          row.Merchant ||
          row['Transaction Description 2'] ||
          row['Transaction Description 1'] ||
          row['DESCRIPTION'] ||
          'Imported Transaction'
        ).trim().slice(0, 120);

        const rawDate = row.date || row.Date || row['Posted Date'] || row['POSTED DATE'] || new Date().toISOString();
        const parsedDate = isNaN(Date.parse(rawDate)) ? new Date() : new Date(rawDate);

        const matchedAccount =
          accounts.find(
            (a) =>
              a.id === (row.accountId || defaultAccountId) ||
              a.name.toLowerCase() === String(row.account || row.Account || '').toLowerCase()
          ) || fallbackAccount;

        const matchedCategory = categories.find(
          (c) =>
            c.id === row.categoryId ||
            c.name.toLowerCase() === String(row.category || row.Category || '').toLowerCase()
        );

        const rawCurrency = String(row.currency || row.Currency || matchedAccount.currency || 'MVR').toUpperCase();
        const currency = rawCurrency === 'USD' ? 'USD' : 'MVR';
        const accCurrency = matchedAccount.currency || 'MVR';
        let balanceDelta = amount;
        if (currency !== accCurrency) {
          balanceDelta =
            currency === 'USD' && accCurrency === 'MVR'
              ? Number((amount * rate).toFixed(2))
              : Number((amount / rate).toFixed(2));
        }

        if (type === 'INCOME') {
          await tx.account.update({
            where: { id: matchedAccount.id },
            data: { balance: { increment: balanceDelta } },
          });
        } else if (type === 'EXPENSE') {
          await tx.account.update({
            where: { id: matchedAccount.id },
            data: { balance: { decrement: balanceDelta } },
          });
        }

        await tx.transaction.create({
          data: {
            userId,
            accountId: matchedAccount.id,
            categoryId: matchedCategory?.id || null,
            type,
            amount,
            currency,
            exchangeRateUsed: rate,
            payee,
            description: row.description || row.Description || row['Transaction Code Description'] || row['TRANSACTION TYPE'] || 'Imported statement transaction',
            notes: row.notes || row.Notes || (row.reference ? `Ref: ${row.reference}` : null),
            date: parsedDate,
            isRecurring: false,
          },
        });

        importedCount++;
      }
    });

    res.status(201).json({
      success: true,
      importedCount,
      message: `Successfully imported ${importedCount} transactions.`,
    });
  } catch (err) {
    next(err);
  }
}

export async function restoreJSONBackup(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const { backup } = req.body;

    if (!backup || typeof backup !== 'object' || !backup.data || typeof backup.data !== 'object') {
      return res.status(400).json({
        success: false,
        message: 'Invalid backup file structure.',
      });
    }

    const goals = Array.isArray(backup.data.goals) ? backup.data.goals.slice(0, 200) : [];
    const bills = Array.isArray(backup.data.bills) ? backup.data.bills.slice(0, 200) : [];
    const loans = Array.isArray(backup.data.loans) ? backup.data.loans.slice(0, 200) : [];

    const validFrequencies = new Set(['ONE_TIME', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']);
    const validBillStatuses = new Set(['UPCOMING', 'PAID', 'OVERDUE', 'PAUSED']);
    const validLoanTypes = new Set(['OWED_BY_ME', 'OWED_TO_ME']);
    const validLoanStatuses = new Set(['ACTIVE', 'PAID_OFF', 'ARCHIVED']);

    let restoredGoals = 0;
    let restoredBills = 0;
    let restoredLoans = 0;

    await prisma.$transaction(async (tx) => {
      for (const g of goals) {
        if (!g || typeof g !== 'object' || typeof g.name !== 'string' || !g.name.trim()) continue;
        const cleanName = g.name.trim().slice(0, 80);
        const exists = await tx.savingsGoal.findFirst({
          where: { userId, name: cleanName },
        });
        if (!exists) {
          const targetAmt = Number(g.targetAmount);
          const currentAmt = Number(g.currentAmount);
          const safeTarget = Number.isFinite(targetAmt) && targetAmt > 0 && targetAmt <= 100_000_000 ? targetAmt : 1000;
          const safeCurrent = Number.isFinite(currentAmt) && currentAmt >= 0 && currentAmt <= 100_000_000 ? currentAmt : 0;
          const parsedTargetDate = g.targetDate && !isNaN(Date.parse(String(g.targetDate))) ? new Date(g.targetDate) : null;

          await tx.savingsGoal.create({
            data: {
              userId,
              name: cleanName,
              targetAmount: safeTarget,
              currentAmount: safeCurrent,
              targetDate: parsedTargetDate,
              color: typeof g.color === 'string' ? g.color.slice(0, 20) : '#8B5CF6',
              icon: typeof g.icon === 'string' ? g.icon.slice(0, 40) : 'piggy-bank',
              description: typeof g.description === 'string' ? g.description.slice(0, 500) : null,
            },
          });
          restoredGoals++;
        }
      }

      for (const b of bills) {
        if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) continue;
        const cleanName = b.name.trim().slice(0, 80);
        const exists = await tx.bill.findFirst({
          where: { userId, name: cleanName },
        });
        if (!exists) {
          const rawAmt = Number(b.amount);
          const safeAmount = Number.isFinite(rawAmt) && rawAmt > 0 && rawAmt <= 100_000_000 ? rawAmt : 10;
          const safeFreq = validFrequencies.has(String(b.frequency)) ? String(b.frequency) : 'MONTHLY';
          const safeStatus = validBillStatuses.has(String(b.status)) ? String(b.status) : 'UPCOMING';
          const parsedDueDate = b.dueDate && !isNaN(Date.parse(String(b.dueDate))) ? new Date(b.dueDate) : new Date();
          const rawDueDay = Number(b.dueDay);
          const safeDueDay = Number.isInteger(rawDueDay) && rawDueDay >= 1 && rawDueDay <= 31 ? rawDueDay : 1;

          await tx.bill.create({
            data: {
              userId,
              name: cleanName,
              amount: safeAmount,
              frequency: safeFreq,
              dueDate: parsedDueDate,
              dueDay: safeDueDay,
              status: safeStatus,
              isSubscription: Boolean(b.isSubscription),
              autoPay: Boolean(b.autoPay),
            },
          });
          restoredBills++;
        }
      }

      for (const l of loans) {
        if (!l || typeof l !== 'object' || typeof l.name !== 'string' || !l.name.trim()) continue;
        const cleanName = l.name.trim().slice(0, 100);
        const exists = await tx.loan.findFirst({
          where: { userId, name: cleanName },
        });
        if (!exists) {
          const origAmt = Number(l.originalAmount);
          const remBal = Number(l.remainingBalance);
          const safeOrig = Number.isFinite(origAmt) && origAmt > 0 && origAmt <= 100_000_000 ? origAmt : 1000;
          const safeRem = Number.isFinite(remBal) && remBal >= 0 && remBal <= 100_000_000 ? remBal : safeOrig;
          const safeType = validLoanTypes.has(String(l.type)) ? String(l.type) : 'OWED_BY_ME';
          const safeStatus = validLoanStatuses.has(String(l.status)) ? String(l.status) : 'ACTIVE';
          const rateVal = Number(l.interestRate);
          const safeRate = Number.isFinite(rateVal) && rateVal >= 0 && rateVal <= 100 ? rateVal : 0;
          const minPay = Number(l.minimumPayment);
          const safeMinPay = Number.isFinite(minPay) && minPay >= 0 && minPay <= 100_000_000 ? minPay : 0;

          await tx.loan.create({
            data: {
              userId,
              name: cleanName,
              type: safeType,
              category: typeof l.category === 'string' ? l.category.slice(0, 40) : 'PERSONAL_LOAN',
              lender: typeof l.lender === 'string' ? l.lender.slice(0, 100) : null,
              originalAmount: safeOrig,
              remainingBalance: safeRem,
              interestRate: safeRate,
              minimumPayment: safeMinPay,
              currency: l.currency === 'USD' ? 'USD' : 'MVR',
              status: safeStatus,
            },
          });
          restoredLoans++;
        }
      }
    });

    res.json({
      success: true,
      message: `Backup restored successfully (${restoredGoals} new goals, ${restoredBills} new bills, ${restoredLoans} new loans merged).`,
    });
  } catch (err) {
    next(err);
  }
}
