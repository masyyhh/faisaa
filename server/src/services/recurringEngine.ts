import type { Transaction } from '@prisma/client';
import prisma from '../prisma/client.js';
import { sendTelegramNotification } from './telegramService.js';

export function advanceNextOccurrence(dateInput: Date | string, frequency: string): Date {
  const d = new Date(dateInput);
  switch (frequency) {
    case 'DAILY':
      d.setDate(d.getDate() + 1);
      break;
    case 'WEEKLY':
      d.setDate(d.getDate() + 7);
      break;
    case 'BIWEEKLY':
      d.setDate(d.getDate() + 14);
      break;
    case 'MONTHLY':
      d.setMonth(d.getMonth() + 1);
      break;
    case 'QUARTERLY':
      d.setMonth(d.getMonth() + 3);
      break;
    case 'YEARLY':
      d.setFullYear(d.getFullYear() + 1);
      break;
    default:
      d.setMonth(d.getMonth() + 1);
  }
  return d;
}

export interface ProcessRecurringResult {
  processedCount: number;
  transactions: Transaction[];
}

/**
 * Process all due recurring transactions for a specific user.
 */
export async function processDueRecurringForUser(userId: string): Promise<ProcessRecurringResult> {
  const now = new Date();

  // Find all active recurring transactions that have reached or passed their nextOccurrence date
  const dueItems = await prisma.recurringTransaction.findMany({
    where: {
      userId,
      isActive: true,
      nextOccurrence: {
        lte: now,
      },
    },
    include: {
      account: true,
      category: true,
      user: true,
    },
  });

  if (dueItems.length === 0) {
    return { processedCount: 0, transactions: [] };
  }

  const processedTransactions: Transaction[] = [];

  for (const item of dueItems) {
    try {
      // Check if end date passed
      if (item.endDate && item.nextOccurrence > item.endDate) {
        await prisma.recurringTransaction.update({
          where: { id: item.id },
          data: { isActive: false },
        });
        continue;
      }

      const nextDate = advanceNextOccurrence(item.nextOccurrence, item.frequency);
      const willDeactivate = item.endDate ? nextDate > item.endDate : false;
      const currency = item.currency || item.account?.currency || 'MVR';
      const accCurrency = item.account?.currency || 'MVR';
      const exchangeRateUsed = Number(item.user?.usdToMvrRate || 15.42);
      let balanceDelta = item.amount;
      if (currency !== accCurrency) {
        balanceDelta =
          currency === 'USD' && accCurrency === 'MVR'
            ? Number((item.amount * exchangeRateUsed).toFixed(2))
            : exchangeRateUsed > 0
            ? Number((item.amount / exchangeRateUsed).toFixed(2))
            : item.amount;
      }

      const result = await prisma.$transaction(async (tx) => {
        // 1. Update account balance
        if (item.type === 'INCOME') {
          await tx.account.update({
            where: { id: item.accountId },
            data: { balance: { increment: balanceDelta } },
          });
        } else {
          await tx.account.update({
            where: { id: item.accountId },
            data: { balance: { decrement: balanceDelta } },
          });
        }

        // 2. Create actual transaction record
        const createdTx = await tx.transaction.create({
          data: {
            userId: item.userId,
            accountId: item.accountId,
            categoryId: item.categoryId || null,
            type: item.type,
            amount: item.amount,
            currency,
            exchangeRateUsed,
            payee: item.payee,
            description:
              item.description ||
              `Automated ${item.frequency.toLowerCase()} payment: ${item.payee}`,
            date: item.nextOccurrence,
            isRecurring: true,
            recurringId: item.id,
          },
          include: {
            account: true,
            category: true,
          },
        });

        // 3. Advance next occurrence
        await tx.recurringTransaction.update({
          where: { id: item.id },
          data: {
            nextOccurrence: nextDate,
            isActive: !willDeactivate,
          },
        });

        // 4. Create in-app notification
        await tx.notification.create({
          data: {
            userId: item.userId,
            title: `Recurring ${item.type === 'INCOME' ? 'Income' : 'Payment'} Auto-Executed`,
            message: `Scheduled ${item.frequency.toLowerCase()} ${item.type.toLowerCase()} "${item.payee}" of ${currency} ${item.amount.toFixed(2)} was logged to ${item.account.name}.`,
            type: 'SYSTEM',
            severity: 'SUCCESS',
            actionUrl: '/transactions',
          },
        });

        return createdTx;
      });

      processedTransactions.push(result);

      // 5. Send Telegram notification if enabled and linked to user
      if (item.user?.telegramEnabled && item.user.telegramChatId) {
        const textMessage = `🔄 *Auto Recurring ${item.type === 'INCOME' ? 'Income' : 'Expense'} Executed*\n\n` +
          `• Payee: *${item.payee}*\n` +
          `• Amount: *${currency} ${item.amount.toFixed(2)}*\n` +
          `• Account: *${item.account.name}*\n` +
          `• Frequency: *${item.frequency}*\n` +
          `• Next Occurrence: *${nextDate.toISOString().split('T')[0]}*`;

        sendTelegramNotification(
          item.user,
          'Recurring Transaction Processed',
          textMessage
        ).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.error('[RecurringEngine] Telegram alert error:', msg);
        });
      }
    } catch (itemErr) {
      console.error(`[RecurringEngine] Error processing recurring tx ${item.id}:`, itemErr);
    }
  }

  return {
    processedCount: processedTransactions.length,
    transactions: processedTransactions,
  };
}

/**
 * Process due recurring transactions across all users.
 */
export async function processAllDueRecurring(): Promise<number> {
  const now = new Date();
  const usersWithDue = await prisma.recurringTransaction.findMany({
    where: {
      isActive: true,
      nextOccurrence: { lte: now },
    },
    select: { userId: true },
    distinct: ['userId'],
  });

  let totalProcessed = 0;
  for (const { userId } of usersWithDue) {
    try {
      const res = await processDueRecurringForUser(userId);
      totalProcessed += res.processedCount;
    } catch (err) {
      console.error(`[RecurringEngine] Error for user ${userId}:`, err);
    }
  }

  return totalProcessed;
}
