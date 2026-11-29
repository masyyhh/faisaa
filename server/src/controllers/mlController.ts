import type { Request, Response } from 'express';
import prisma from '../prisma/client.js';
import { DEFAULT_USD_TO_MVR_RATE } from '../utils/currency.js';
import {
  getUserMLInsights,
  predictCategoryNaiveBayes,
  predictShoppingItemDetails,
} from '../services/mlEngine.js';

/**
 * GET /api/ml/insights
 * Runs all on-device privacy-first ML models for the authenticated user:
 *  - Unsupervised Spending Anomaly & Duplicate Charge Detector (Modified Z-Score / MAD)
 *  - Holt-Winters Double Exponential Smoothing 30-Day Balance & Cashflow Forecaster
 *  - Automatic Recurring Subscription Discovery (Inter-arrival & CV clustering)
 */
export const getMLInsights = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const rate = Number(req.user!.usdToMvrRate || DEFAULT_USD_TO_MVR_RATE);

    const insights = await getUserMLInsights(userId, rate);

    res.json({
      success: true,
      ...insights,
    });
  } catch (err: unknown) {
    console.error('[MLController] Error generating ML insights:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to generate on-device ML insights.',
    });
  }
};

/**
 * POST /api/ml/classify-transaction
 * Per-user Multinomial Naive Bayes / TF-IDF Transaction Classifier.
 * Body: { text: string, type?: 'INCOME' | 'EXPENSE' }
 */
export const classifyTransactionText = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const text = String(req.body.text || '').trim();
    const txType: 'INCOME' | 'EXPENSE' =
      req.body.type === 'INCOME' ? 'INCOME' : 'EXPENSE';

    if (!text) {
      return res.json({
        success: true,
        prediction: null,
      });
    }

    const [categories, historicalTransactions] = await Promise.all([
      prisma.category.findMany({
        where: { userId },
      }),
      prisma.transaction.findMany({
        where: { userId, categoryId: { not: null } },
        select: {
          payee: true,
          description: true,
          categoryId: true,
          type: true,
        },
        orderBy: { date: 'desc' },
        take: 400,
      }),
    ]);

    const prediction = predictCategoryNaiveBayes(
      text,
      txType,
      categories,
      historicalTransactions
    );

    res.json({
      success: true,
      prediction,
    });
  } catch (err: unknown) {
    console.error('[MLController] Error classifying transaction:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to classify transaction text.',
    });
  }
};

/**
 * POST /api/ml/predict-shopping-item
 * Per-user EWMA Price Regressor + Store/Unit/Category Predictor for Shopping List items.
 * Body: { name: string }
 */
export const predictShoppingItem = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const itemName = String(req.body.name || '').trim();

    if (!itemName) {
      return res.json({
        success: true,
        prediction: null,
      });
    }

    const [pastItems, categories, historicalTransactions] = await Promise.all([
      prisma.shoppingListItem.findMany({
        where: { userId },
        include: {
          list: {
            select: {
              store: true,
              categoryId: true,
              currency: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 400,
      }),
      prisma.category.findMany({
        where: { userId },
      }),
      prisma.transaction.findMany({
        where: { userId, categoryId: { not: null } },
        select: {
          payee: true,
          description: true,
          categoryId: true,
          type: true,
        },
        orderBy: { date: 'desc' },
        take: 300,
      }),
    ]);

    const prediction = predictShoppingItemDetails(
      itemName,
      pastItems,
      categories,
      historicalTransactions
    );

    res.json({
      success: true,
      prediction,
    });
  } catch (err: unknown) {
    console.error('[MLController] Error predicting shopping item:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to predict shopping item details.',
    });
  }
};
