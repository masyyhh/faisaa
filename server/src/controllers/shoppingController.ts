import type { Request, Response, NextFunction } from 'express';
import prisma from '../prisma/client.js';
import {
  shoppingListSchema,
  shoppingListItemInputSchema,
  shoppingCheckoutSchema,
} from '../validators/schemas.js';
import { toMVR, DEFAULT_USD_TO_MVR_RATE } from '../utils/currency.js';
import { sendTelegramNotification } from '../services/telegramService.js';
import { searchLocalProducts } from '../services/localCatalogService.js';

/**
 * Helper to compute enriched shopping list metrics.
 */
function enrichShoppingList(
  list: any,
  budgetByCategoryId: Map<string, { budgeted: number; spent: number; remaining: number }>,
  rate: number
) {
  const items = Array.isArray(list.items) ? list.items : [];
  let estimatedTotal = 0;
  let checkedTotal = 0;
  let uncheckedTotal = 0;
  let checkedCount = 0;

  for (const item of items) {
    const qty = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
    const estPrice = Number(item.estimatedPrice) || 0;
    const actPrice =
      item.actualPrice !== null && item.actualPrice !== undefined
        ? Number(item.actualPrice)
        : estPrice;

    const itemEstTotal = estPrice * qty;
    const itemEffectiveTotal = actPrice * qty;

    estimatedTotal += itemEstTotal;
    if (item.isChecked) {
      checkedCount += 1;
      checkedTotal += itemEffectiveTotal;
    } else {
      uncheckedTotal += itemEstTotal;
    }
  }

  estimatedTotal = Number(estimatedTotal.toFixed(2));
  checkedTotal = Number(checkedTotal.toFixed(2));
  uncheckedTotal = Number(uncheckedTotal.toFixed(2));
  const totalCount = items.length;
  const progressPercentage =
    totalCount > 0 ? Number(((checkedCount / totalCount) * 100).toFixed(1)) : 0;

  const estimatedTotalMvr = toMVR(estimatedTotal, list.currency, rate);
  const checkedTotalMvr = toMVR(checkedTotal, list.currency, rate);

  const categoryBudget = list.categoryId ? budgetByCategoryId.get(list.categoryId) || null : null;

  return {
    ...list,
    estimatedTotal,
    checkedTotal,
    uncheckedTotal,
    estimatedTotalMvr,
    checkedTotalMvr,
    checkedCount,
    totalCount,
    progressPercentage,
    categoryBudget,
  };
}

/**
 * GET /api/shopping-lists
 */
export async function getShoppingLists(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const startOfMonth = new Date(year, month - 1, 1);
    const endOfMonth = new Date(year, month, 0, 23, 59, 59, 999);

    const [lists, budgets, monthExpenses] = await Promise.all([
      prisma.shoppingList.findMany({
        where: { userId },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        include: {
          account: { select: { id: true, name: true, currency: true, color: true, institution: true } },
          category: { select: { id: true, name: true, icon: true, color: true } },
          items: {
            orderBy: [{ isChecked: 'asc' }, { createdAt: 'asc' }],
          },
        },
      }),
      prisma.budget.findMany({
        where: { userId, month, year },
      }),
      prisma.transaction.findMany({
        where: {
          userId,
          type: 'EXPENSE',
          date: { gte: startOfMonth, lte: endOfMonth },
        },
        select: { categoryId: true, amount: true, currency: true },
      }),
    ]);

    const spentByCategory = new Map<string, number>();
    for (const tx of monthExpenses) {
      if (!tx.categoryId) continue;
      const mvrAmt = toMVR(tx.amount, tx.currency, rate);
      spentByCategory.set(tx.categoryId, (spentByCategory.get(tx.categoryId) || 0) + mvrAmt);
    }

    const budgetByCategoryId = new Map<string, { budgeted: number; spent: number; remaining: number }>();
    for (const b of budgets) {
      const spent = Number((spentByCategory.get(b.categoryId) || 0).toFixed(2));
      const remaining = Number(Math.max(0, b.amount - spent).toFixed(2));
      budgetByCategoryId.set(b.categoryId, {
        budgeted: b.amount,
        spent,
        remaining,
      });
    }

    const enriched = lists.map((l) => enrichShoppingList(l, budgetByCategoryId, rate));
    const activeLists = enriched.filter((l) => l.status === 'ACTIVE');

    const totalPlannedMvr = Number(
      activeLists.reduce((s, l) => s + l.estimatedTotalMvr, 0).toFixed(2)
    );
    const totalInCartMvr = Number(
      activeLists.reduce((s, l) => s + l.checkedTotalMvr, 0).toFixed(2)
    );
    const totalActiveItems = activeLists.reduce((s, l) => s + l.totalCount, 0);
    const totalCheckedItems = activeLists.reduce((s, l) => s + l.checkedCount, 0);

    res.json({
      success: true,
      shoppingLists: enriched,
      summary: {
        activeListsCount: activeLists.length,
        completedListsCount: enriched.filter((l) => l.status === 'COMPLETED').length,
        totalPlannedMvr,
        totalInCartMvr,
        totalActiveItems,
        totalCheckedItems,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/shopping-lists
 */
export async function createShoppingList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const parsed = shoppingListSchema.parse(req.body);

    if (parsed.accountId) {
      const acc = await prisma.account.findFirst({ where: { id: parsed.accountId, userId } });
      if (!acc) {
        res.status(403).json({ success: false, message: 'Selected account not found or unauthorized.' });
        return;
      }
    }

    if (parsed.categoryId) {
      const cat = await prisma.category.findFirst({ where: { id: parsed.categoryId, userId } });
      if (!cat) {
        res.status(403).json({ success: false, message: 'Selected category not found or unauthorized.' });
        return;
      }
    }

    const created = await prisma.shoppingList.create({
      data: {
        userId,
        name: parsed.name,
        store: parsed.store || null,
        currency: parsed.currency || 'MVR',
        accountId: parsed.accountId || null,
        categoryId: parsed.categoryId || null,
        status: parsed.status || 'ACTIVE',
        color: parsed.color || '#10B981',
        icon: parsed.icon || 'shopping-cart',
        notes: parsed.notes || null,
        ...(parsed.items && parsed.items.length > 0
          ? {
              items: {
                create: parsed.items.map((item) => ({
                  userId,
                  name: item.name,
                  quantity: item.quantity ?? 1,
                  unit: item.unit || null,
                  estimatedPrice: item.estimatedPrice ?? 0,
                  actualPrice: item.actualPrice ?? null,
                  isChecked: Boolean(item.isChecked),
                  notes: item.notes || null,
                })),
              },
            }
          : {}),
      },
      include: {
        account: { select: { id: true, name: true, currency: true, color: true, institution: true } },
        category: { select: { id: true, name: true, icon: true, color: true } },
        items: { orderBy: [{ isChecked: 'asc' }, { createdAt: 'asc' }] },
      },
    });

    res.status(201).json({
      success: true,
      shoppingList: enrichShoppingList(created, new Map(), rate),
      message: 'Shopping list created!',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/shopping-lists/:id
 */
export async function updateShoppingList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const id = req.params.id as string;

    const existing = await prisma.shoppingList.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Shopping list not found.' });
      return;
    }

    const parsed = shoppingListSchema.partial().parse(req.body);

    if (parsed.accountId) {
      const acc = await prisma.account.findFirst({ where: { id: parsed.accountId, userId } });
      if (!acc) {
        res.status(403).json({ success: false, message: 'Selected account not found or unauthorized.' });
        return;
      }
    }

    if (parsed.categoryId) {
      const cat = await prisma.category.findFirst({ where: { id: parsed.categoryId, userId } });
      if (!cat) {
        res.status(403).json({ success: false, message: 'Selected category not found or unauthorized.' });
        return;
      }
    }

    const updated = await prisma.shoppingList.update({
      where: { id },
      data: {
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.store !== undefined ? { store: parsed.store || null } : {}),
        ...(parsed.currency ? { currency: parsed.currency } : {}),
        ...(parsed.accountId !== undefined ? { accountId: parsed.accountId || null } : {}),
        ...(parsed.categoryId !== undefined ? { categoryId: parsed.categoryId || null } : {}),
        ...(parsed.status ? { status: parsed.status } : {}),
        ...(parsed.color ? { color: parsed.color } : {}),
        ...(parsed.icon ? { icon: parsed.icon } : {}),
        ...(parsed.notes !== undefined ? { notes: parsed.notes || null } : {}),
      },
      include: {
        account: { select: { id: true, name: true, currency: true, color: true, institution: true } },
        category: { select: { id: true, name: true, icon: true, color: true } },
        items: { orderBy: [{ isChecked: 'asc' }, { createdAt: 'asc' }] },
      },
    });

    res.json({
      success: true,
      shoppingList: enrichShoppingList(updated, new Map(), rate),
      message: 'Shopping list updated.',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/shopping-lists/:id
 */
export async function deleteShoppingList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;

    const existing = await prisma.shoppingList.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Shopping list not found.' });
      return;
    }

    await prisma.shoppingList.delete({ where: { id } });

    res.json({
      success: true,
      message: 'Shopping list deleted.',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/shopping-lists/:id/items
 */
export async function addShoppingListItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const listId = req.params.id as string;

    const list = await prisma.shoppingList.findFirst({ where: { id: listId, userId } });
    if (!list) {
      res.status(404).json({ success: false, message: 'Shopping list not found.' });
      return;
    }

    const parsed = shoppingListItemInputSchema.parse(req.body);

    const item = await prisma.shoppingListItem.create({
      data: {
        listId,
        userId,
        name: parsed.name,
        quantity: parsed.quantity ?? 1,
        unit: parsed.unit || null,
        estimatedPrice: parsed.estimatedPrice ?? 0,
        actualPrice: parsed.actualPrice ?? null,
        isChecked: Boolean(parsed.isChecked),
        notes: parsed.notes || null,
      },
    });

    res.status(201).json({
      success: true,
      item,
      message: 'Item added to list.',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/shopping-lists/:id/items/:itemId
 */
export async function updateShoppingListItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const listId = req.params.id as string;
    const itemId = req.params.itemId as string;

    const existing = await prisma.shoppingListItem.findFirst({
      where: { id: itemId, listId, userId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Shopping list item not found.' });
      return;
    }

    const parsed = shoppingListItemInputSchema.partial().parse(req.body);

    const updated = await prisma.shoppingListItem.update({
      where: { id: itemId },
      data: {
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.quantity !== undefined ? { quantity: parsed.quantity } : {}),
        ...(parsed.unit !== undefined ? { unit: parsed.unit || null } : {}),
        ...(parsed.estimatedPrice !== undefined ? { estimatedPrice: parsed.estimatedPrice } : {}),
        ...(parsed.actualPrice !== undefined ? { actualPrice: parsed.actualPrice } : {}),
        ...(parsed.isChecked !== undefined ? { isChecked: parsed.isChecked } : {}),
        ...(parsed.notes !== undefined ? { notes: parsed.notes || null } : {}),
      },
    });

    res.json({
      success: true,
      item: updated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/shopping-lists/:id/items/:itemId
 */
export async function deleteShoppingListItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const listId = req.params.id as string;
    const itemId = req.params.itemId as string;

    const existing = await prisma.shoppingListItem.findFirst({
      where: { id: itemId, listId, userId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Shopping list item not found.' });
      return;
    }

    await prisma.shoppingListItem.delete({ where: { id: itemId } });

    res.json({
      success: true,
      message: 'Item removed.',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/shopping-lists/:id/reset
 * Resets a completed list back to ACTIVE and unchecks all items for weekly reuse ("Shop Again").
 */
export async function resetShoppingList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const id = req.params.id as string;

    const existing = await prisma.shoppingList.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Shopping list not found.' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.shoppingListItem.updateMany({
        where: { listId: id, userId },
        data: { isChecked: false, actualPrice: null },
      });

      return tx.shoppingList.update({
        where: { id },
        data: { status: 'ACTIVE', transactionId: null },
        include: {
          account: { select: { id: true, name: true, currency: true, color: true, institution: true } },
          category: { select: { id: true, name: true, icon: true, color: true } },
          items: { orderBy: [{ isChecked: 'asc' }, { createdAt: 'asc' }] },
        },
      });
    });

    res.json({
      success: true,
      shoppingList: enrichShoppingList(updated, new Map(), rate),
      message: 'Shopping list reset and ready to shop again!',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/shopping-lists/:id/checkout
 * Atomically checks out checked items (or all items if none checked), deducts from account,
 * creates an itemized EXPENSE transaction, and marks the list COMPLETED (or resets if recurring).
 */
export async function checkoutShoppingList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);
    const id = req.params.id as string;
    const parsed = shoppingCheckoutSchema.parse(req.body || {});

    const list = await prisma.shoppingList.findFirst({
      where: { id, userId },
      include: { items: true },
    });

    if (!list) {
      res.status(404).json({ success: false, message: 'Shopping list not found.' });
      return;
    }

    if (list.items.length === 0) {
      res.status(400).json({
        success: false,
        message: 'Add at least one item to the shopping list before checking out.',
      });
      return;
    }

    const checkedItems = list.items.filter((i) => i.isChecked);
    const itemsToBill = checkedItems.length > 0 ? checkedItems : list.items;

    const totalInListCurrency = Number(
      itemsToBill
        .reduce((sum, item) => {
          const qty = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
          const unitPrice =
            item.actualPrice !== null && item.actualPrice !== undefined
              ? Number(item.actualPrice)
              : Number(item.estimatedPrice) || 0;
          return sum + unitPrice * qty;
        }, 0)
        .toFixed(2)
    );

    if (totalInListCurrency <= 0) {
      res.status(400).json({
        success: false,
        message: 'Checkout total must be greater than zero. Please set item prices first.',
      });
      return;
    }

    const targetAccountId = parsed.accountId || list.accountId;
    let targetAccount = targetAccountId
      ? await prisma.account.findFirst({ where: { id: targetAccountId, userId } })
      : null;

    if (targetAccountId && !targetAccount) {
      res.status(403).json({
        success: false,
        message: 'Selected payment account not found or unauthorized.',
      });
      return;
    }

    if (!targetAccount) {
      targetAccount =
        (await prisma.account.findFirst({
          where: { userId, isDefault: true, isActive: true },
        })) ||
        (await prisma.account.findFirst({
          where: { userId, isActive: true },
        }));
    }

    if (!targetAccount) {
      res.status(400).json({
        success: false,
        message: 'No active account found to record the shopping expense.',
      });
      return;
    }

    const targetCategoryId = parsed.categoryId || list.categoryId;
    if (targetCategoryId) {
      const cat = await prisma.category.findFirst({ where: { id: targetCategoryId, userId } });
      if (!cat) {
        res.status(403).json({
          success: false,
          message: 'Selected category not found or unauthorized.',
        });
        return;
      }
    }

    const listCurrency = list.currency || 'MVR';
    const accCurrency = targetAccount.currency || 'MVR';
    let accountDeduction = totalInListCurrency;
    if (listCurrency !== accCurrency) {
      accountDeduction =
        listCurrency === 'USD' && accCurrency === 'MVR'
          ? Number((totalInListCurrency * rate).toFixed(2))
          : rate > 0
          ? Number((totalInListCurrency / rate).toFixed(2))
          : totalInListCurrency;
    }

    const itemSummaryText = itemsToBill
      .map((i) => `${i.name}${i.quantity !== 1 ? ` x${i.quantity}` : ''}`)
      .slice(0, 15)
      .join(', ');

    const payeeName = (list.store && list.store.trim()) ? list.store.trim() : list.name;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Deduct from chosen account
      await tx.account.update({
        where: { id: targetAccount!.id },
        data: { balance: { decrement: accountDeduction } },
      });

      // 2. Create EXPENSE transaction in ledger
      const createdTx = await tx.transaction.create({
        data: {
          userId,
          accountId: targetAccount!.id,
          categoryId: targetCategoryId || null,
          type: 'EXPENSE',
          amount: totalInListCurrency,
          currency: listCurrency,
          exchangeRateUsed: rate,
          payee: payeeName,
          description: `Shopping List Checkout: ${list.name} (${itemsToBill.length} items)`,
          notes: parsed.notes || `Items: ${itemSummaryText}`,
          date: new Date(),
          isRecurring: false,
        },
      });

      // 3. Either reset checkboxes for recurring reuse or mark list COMPLETED
      if (parsed.resetAfterCheckout) {
        await tx.shoppingListItem.updateMany({
          where: { listId: id, userId },
          data: { isChecked: false, actualPrice: null },
        });
      } else {
        await tx.shoppingListItem.updateMany({
          where: { id: { in: itemsToBill.map((i) => i.id) }, userId },
          data: { isChecked: true },
        });
      }

      const updatedList = await tx.shoppingList.update({
        where: { id },
        data: {
          status: parsed.resetAfterCheckout ? 'ACTIVE' : 'COMPLETED',
          transactionId: createdTx.id,
          accountId: targetAccount!.id,
          categoryId: targetCategoryId || list.categoryId,
        },
        include: {
          account: { select: { id: true, name: true, currency: true, color: true, institution: true } },
          category: { select: { id: true, name: true, icon: true, color: true } },
          items: { orderBy: [{ isChecked: 'asc' }, { createdAt: 'asc' }] },
        },
      });

      return { createdTx, updatedList };
    });

    const sym = listCurrency === 'USD' ? '$' : 'MVR ';
    sendTelegramNotification(
      req.user!,
      `Shopping Checkout: ${payeeName}`,
      `Checked out "${list.name}" (${itemsToBill.length} items) for ${sym}${totalInListCurrency.toLocaleString()} from ${targetAccount.name}.`
    ).catch(() => {});

    res.json({
      success: true,
      transaction: result.createdTx,
      shoppingList: enrichShoppingList(result.updatedList, new Map(), rate),
      message: `Checked out ${itemsToBill.length} item(s) (${sym}${totalInListCurrency.toFixed(2)}) and logged to ${targetAccount.name}!`,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/shopping-lists/products/search?q=...
 * Searches live Maldivian local shop prices via Aguheyo and Agumagu (Ministry of Economic Development).
 */
export const searchLocalShopProducts = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const query = String(req.query.q || req.query.query || '').trim();
    const result = await searchLocalProducts(query);
    res.json(result);
  } catch (err) {
    next(err);
  }
};
