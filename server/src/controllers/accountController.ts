import type { Request, Response, NextFunction } from 'express';
import prisma from '../prisma/client.js';
import { accountSchema, transferSchema } from '../validators/schemas.js';
import { toMVR, toUSD } from '../utils/currency.js';

export async function getAccounts(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || 15.42);
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const accounts = await prisma.account.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { createdAt: 'asc' }],
      include: {
        transactions: {
          where: { date: { gte: startOfMonth } },
          select: { type: true, amount: true, currency: true },
        },
        _count: {
          select: { transactions: true },
        },
      },
    });

    // Auto-heal: If user has accounts but none is marked as default, designate the first active account as default
    if (accounts.length > 0 && !accounts.some((a) => a.isDefault)) {
      const defaultCandidate = accounts.find((a) => a.isActive) || accounts[0];
      await prisma.account.update({
        where: { id: defaultCandidate.id },
        data: { isDefault: true },
      });
      defaultCandidate.isDefault = true;
    }

    const convertToAccCurrency = (amount: number, txCurrency: string, accCurrency: string) => {
      if (!txCurrency || txCurrency === accCurrency) return amount;
      if (txCurrency === 'USD' && accCurrency === 'MVR') return amount * rate;
      if (txCurrency === 'MVR' && accCurrency === 'USD') return rate > 0 ? amount / rate : amount;
      return amount;
    };

    const enriched = accounts.map((acc) => {
      const monthlyIncome = Number(
        acc.transactions
          .filter((t) => t.type === 'INCOME')
          .reduce((sum, t) => sum + convertToAccCurrency(t.amount, t.currency, acc.currency), 0)
          .toFixed(2)
      );
      const monthlyExpenses = Number(
        acc.transactions
          .filter((t) => t.type === 'EXPENSE')
          .reduce((sum, t) => sum + convertToAccCurrency(t.amount, t.currency, acc.currency), 0)
          .toFixed(2)
      );
      const { transactions, ...rest } = acc;

      const balanceInMvr = toMVR(acc.balance, acc.currency, rate);
      const balanceInUsd = toUSD(acc.balance, acc.currency, rate);

      return {
        ...rest,
        balanceInMvr,
        balanceInUsd,
        monthlyIncome,
        monthlyExpenses,
        transactionCount: acc._count.transactions,
      };
    });

    const totalAssetsMvr = enriched
      .filter((a) => a.isActive && !['CREDIT_CARD', 'LOAN'].includes(a.type) && a.balance >= 0)
      .reduce((s, a) => s + a.balanceInMvr, 0);

    const totalLiabilitiesMvr = enriched
      .filter((a) => a.isActive && (['CREDIT_CARD', 'LOAN'].includes(a.type) || a.balance < 0))
      .reduce((s, a) => s + Math.abs(a.balanceInMvr), 0);

    const totalBalanceMvr = enriched
      .filter((a) => a.isActive)
      .reduce((s, a) => s + a.balanceInMvr, 0);

    res.json({
      success: true,
      usdToMvrRate: rate,
      accounts: enriched,
      summary: {
        totalBalance: Number(totalBalanceMvr.toFixed(2)),
        totalBalanceUsd: toUSD(totalBalanceMvr, 'MVR', rate),
        totalAssets: Number(totalAssetsMvr.toFixed(2)),
        totalAssetsUsd: toUSD(totalAssetsMvr, 'MVR', rate),
        totalLiabilities: Number(totalLiabilitiesMvr.toFixed(2)),
        totalLiabilitiesUsd: toUSD(totalLiabilitiesMvr, 'MVR', rate),
        netWorth: Number((totalAssetsMvr - totalLiabilitiesMvr).toFixed(2)),
        netWorthUsd: toUSD(totalAssetsMvr - totalLiabilitiesMvr, 'MVR', rate),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getAccountById(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || 15.42);
    const id = req.params.id as string;

    const [account, allTxs] = await Promise.all([
      prisma.account.findFirst({
        where: { id, userId },
        include: {
          transactions: {
            orderBy: { date: 'desc' },
            take: 30,
            include: {
              category: true,
              transferToAccount: { select: { id: true, name: true, currency: true } },
              transactionTags: { include: { tag: true } },
            },
          },
        },
      }),
      prisma.transaction.findMany({
        where: {
          userId,
          OR: [{ accountId: id }, { transferToAccountId: id }],
        },
        orderBy: { date: 'asc' },
        select: {
          accountId: true,
          transferToAccountId: true,
          type: true,
          amount: true,
          currency: true,
          exchangeRateUsed: true,
          date: true,
        },
      }),
    ]);

    if (!account) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    const convertToAcc = (amount: number, txCurrency: string | null | undefined, txRate?: number | null) => {
      const r = Number(txRate || rate || 15.42);
      const c = txCurrency || account.currency || 'MVR';
      if (c === account.currency) return amount;
      if (c === 'USD' && account.currency === 'MVR') return amount * r;
      if (c === 'MVR' && account.currency === 'USD') return r > 0 ? amount / r : amount;
      return amount;
    };

    const totalIncome = Number(
      allTxs
        .filter((t) => t.accountId === id && t.type === 'INCOME')
        .reduce((s, t) => s + convertToAcc(t.amount, t.currency, t.exchangeRateUsed), 0)
        .toFixed(2)
    );
    const totalExpenses = Number(
      allTxs
        .filter((t) => t.accountId === id && t.type === 'EXPENSE')
        .reduce((s, t) => s + convertToAcc(t.amount, t.currency, t.exchangeRateUsed), 0)
        .toFixed(2)
    );

    const now = new Date();
    const balanceHistory: Array<{ month: string; balance: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const mDate = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const nextMDate = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const monthName = mDate.toLocaleString('en-US', { month: 'short' });

      const txsAfterPeriod = allTxs.filter((t) => new Date(t.date) >= nextMDate);
      let netAfter = 0;
      for (const tx of txsAfterPeriod) {
        const convertedAmt = convertToAcc(tx.amount, tx.currency, tx.exchangeRateUsed);
        if (tx.accountId === id) {
          if (tx.type === 'INCOME') netAfter += convertedAmt;
          else if (tx.type === 'EXPENSE') netAfter -= convertedAmt;
          else if (tx.type === 'TRANSFER') netAfter -= convertedAmt;
        }
        if (tx.transferToAccountId === id && tx.type === 'TRANSFER') {
          netAfter += convertedAmt;
        }
      }

      balanceHistory.push({
        month: monthName,
        balance: Number((account.balance - netAfter).toFixed(2)),
      });
    }

    res.json({
      success: true,
      account: {
        ...account,
        balanceInMvr: toMVR(account.balance, account.currency, rate),
        balanceInUsd: toUSD(account.balance, account.currency, rate),
        totalIncome,
        totalExpenses,
        balanceHistory,
        transactions: (account.transactions || []).map((tx) => ({
          ...tx,
          tags: (tx.transactionTags || []).map((tt) => tt?.tag?.name).filter(Boolean),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function createAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = accountSchema.parse(req.body);
    const userId = req.user!.id;
    // PCI-DSS / Financial Data Protection: Strip any raw account number, retaining only sanitized lastFour
    const { accountNumber: _rawNum, ...accountData } = parsed;

    const existingCount = await prisma.account.count({ where: { userId } });
    const shouldBeDefault = parsed.isDefault || existingCount === 0;

    const account = await prisma.$transaction(async (tx) => {
      if (shouldBeDefault) {
        await tx.account.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
      }

      return tx.account.create({
        data: {
          ...accountData,
          isDefault: shouldBeDefault,
          currency: parsed.currency || 'MVR',
          initialBalance: parsed.balance,
          userId,
        },
      });
    });

    res.status(201).json({
      success: true,
      account,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = req.params.id as string;
    const userId = req.user!.id;
    const existing = await prisma.account.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    const parsed = accountSchema.partial().parse(req.body);
    const { accountNumber: _rawNum, ...accountData } = parsed;

    const updated = await prisma.$transaction(async (tx) => {
      if (accountData.isDefault) {
        await tx.account.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
      }

      return tx.account.update({
        where: { id },
        data: accountData,
      });
    });

    res.json({
      success: true,
      account: updated,
    });
  } catch (err) {
    next(err);
  }
}

export async function setDefaultAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;

    const existing = await prisma.account.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.account.updateMany({
        where: { userId },
        data: { isDefault: false },
      });
      return tx.account.update({
        where: { id },
        data: { isDefault: true, isActive: true },
      });
    });

    res.json({
      success: true,
      account: updated,
      message: `${updated.name} set as default account.`,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = req.params.id as string;
    const userId = req.user!.id;
    const existing = await prisma.account.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.account.delete({ where: { id } });
      if (existing.isDefault) {
        const nextDefault = await tx.account.findFirst({
          where: { userId },
          orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
        });
        if (nextDefault) {
          await tx.account.update({
            where: { id: nextDefault.id },
            data: { isDefault: true },
          });
        }
      }
    });

    res.json({
      success: true,
      message: 'Account deleted successfully.',
    });
  } catch (err) {
    next(err);
  }
}

export async function transferBetweenAccounts(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = transferSchema.parse(req.body);
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || 15.42);

    if (parsed.fromAccountId === parsed.toAccountId) {
      return res.status(400).json({
        success: false,
        message: 'Source and destination accounts must be different.',
      });
    }

    const [fromAcc, toAcc] = await Promise.all([
      prisma.account.findFirst({ where: { id: parsed.fromAccountId, userId } }),
      prisma.account.findFirst({ where: { id: parsed.toAccountId, userId } }),
    ]);

    if (!fromAcc || !toAcc) {
      return res.status(404).json({
        success: false,
        message: 'One or both accounts could not be found.',
      });
    }

    // If transferring between USD and MVR accounts, automatically apply exchange rate conversion!
    let creditAmount = parsed.amount;
    if (fromAcc.currency === 'USD' && toAcc.currency === 'MVR') {
      creditAmount = Number((parsed.amount * rate).toFixed(2));
    } else if (fromAcc.currency === 'MVR' && toAcc.currency === 'USD') {
      creditAmount = Number((parsed.amount / rate).toFixed(2));
    }

    const transferDate = parsed.date ? new Date(parsed.date) : new Date();

    const result = await prisma.$transaction(async (tx) => {
      const updatedFrom = await tx.account.update({
        where: { id: fromAcc.id },
        data: { balance: { decrement: parsed.amount } },
      });

      const updatedTo = await tx.account.update({
        where: { id: toAcc.id },
        data: { balance: { increment: creditAmount } },
      });

      const transferTx = await tx.transaction.create({
        data: {
          userId,
          accountId: fromAcc.id,
          transferToAccountId: toAcc.id,
          type: 'TRANSFER',
          amount: parsed.amount,
          currency: fromAcc.currency,
          exchangeRateUsed: rate,
          payee: `Transfer: ${fromAcc.name} (${fromAcc.currency}) → ${toAcc.name} (${toAcc.currency})`,
          description:
            fromAcc.currency !== toAcc.currency
              ? `Cross-currency transfer at 1 USD = MVR ${rate}`
              : parsed.description || `Internal transfer to ${toAcc.name}`,
          notes: parsed.notes || null,
          date: transferDate,
        },
        include: {
          account: true,
          transferToAccount: true,
        },
      });

      return { updatedFrom, updatedTo, transferTx };
    });

    res.status(201).json({
      success: true,
      message: 'Transfer completed successfully.',
      transaction: result.transferTx,
      fromAccount: result.updatedFrom,
      toAccount: result.updatedTo,
    });
  } catch (err) {
    next(err);
  }
}
