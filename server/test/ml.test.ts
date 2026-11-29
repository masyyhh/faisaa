import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  predictCategoryNaiveBayes,
  predictShoppingItemDetails,
  detectSpendingAnomalies,
  forecastCashflowHoltWinters,
  discoverRecurringSubscriptions,
} from '../src/services/mlEngine.js';

const mockCategories = [
  { id: 'cat-food', name: 'Food & Dining', type: 'EXPENSE' },
  { id: 'cat-grocery', name: 'Groceries', type: 'EXPENSE' },
  { id: 'cat-bills', name: 'Bills & Utilities', type: 'EXPENSE' },
  { id: 'cat-ent', name: 'Entertainment', type: 'EXPENSE' },
  { id: 'cat-income', name: 'Salary', type: 'INCOME' },
];

describe('On-Device Privacy-First Machine Learning Engine (mlEngine.ts)', () => {
  it('1. Per-User Multinomial Naive Bayes / TF-IDF Transaction Classifier learns user history and domain priors', () => {
    const userHistory = [
      { payee: 'Meraki Coffee Roasters', description: 'Flat white', categoryId: 'cat-food', type: 'EXPENSE' },
      { payee: 'Meraki Coffee', description: 'Morning espresso', categoryId: 'cat-food', type: 'EXPENSE' },
      { payee: 'Redwave Mega Mall', description: 'Weekly groceries', categoryId: 'cat-grocery', type: 'EXPENSE' },
      { payee: 'STELCO Electricity', description: 'Monthly power bill', categoryId: 'cat-bills', type: 'EXPENSE' },
    ];

    const pred1 = predictCategoryNaiveBayes('Meraki Coffee', 'EXPENSE', mockCategories, userHistory);
    assert.ok(pred1);
    assert.equal(pred1.categoryId, 'cat-food');
    assert.equal(pred1.source, 'naive_bayes_user_history');
    assert.ok(pred1.confidence > 0.5);

    const pred2 = predictCategoryNaiveBayes('Dhiraagu Fibre Broadband', 'EXPENSE', mockCategories, userHistory);
    assert.ok(pred2);
    assert.equal(pred2.categoryId, 'cat-bills');
  });

  it('2. EWMA Shopping Item Price & Store Regressor predicts unit price and store from past shopping trips', () => {
    const pastItems = [
      {
        name: 'Almond Milk',
        estimatedPrice: 60,
        actualPrice: 62,
        unit: 'carton',
        createdAt: new Date('2026-01-10'),
        list: { store: 'Redwave', categoryId: 'cat-grocery', currency: 'MVR' },
      },
      {
        name: 'Almond Milk',
        estimatedPrice: 65,
        actualPrice: 68,
        unit: 'carton',
        createdAt: new Date('2026-02-15'),
        list: { store: 'Redwave', categoryId: 'cat-grocery', currency: 'MVR' },
      },
    ];

    const pred = predictShoppingItemDetails('Almond Milk', pastItems, mockCategories, []);
    assert.ok(pred.predictedPrice !== null);
    // EWMA (alpha=0.45): 0.45 * 68 + 0.55 * 62 = 30.6 + 34.1 = 64.7
    assert.ok(Math.abs(pred.predictedPrice - 64.7) < 0.1);
    assert.equal(pred.predictedStore, 'Redwave');
    assert.equal(pred.predictedUnit, 'carton');
    assert.equal(pred.sampleSize, 2);
  });

  it('3. Unsupervised Spending Anomaly Detector identifies 24h duplicate charges and Modified Z-Score (MAD) outliers', () => {
    const now = new Date();
    const txs = [
      // Normal baseline food transactions (~85-105 MVR)
      { id: 't1', type: 'EXPENSE', amount: 85, currency: 'MVR', payee: 'Cafe A', date: new Date(now.getTime() - 15 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      { id: 't2', type: 'EXPENSE', amount: 95, currency: 'MVR', payee: 'Cafe B', date: new Date(now.getTime() - 12 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      { id: 't3', type: 'EXPENSE', amount: 100, currency: 'MVR', payee: 'Cafe C', date: new Date(now.getTime() - 9 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      { id: 't4', type: 'EXPENSE', amount: 90, currency: 'MVR', payee: 'Cafe D', date: new Date(now.getTime() - 6 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      { id: 't5', type: 'EXPENSE', amount: 105, currency: 'MVR', payee: 'Cafe E', date: new Date(now.getTime() - 4 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      // Extreme statistical outlier in Food & Dining (1,850 MVR)
      { id: 't-outlier', type: 'EXPENSE', amount: 1850, currency: 'MVR', payee: 'Luxury Banquet', date: new Date(now.getTime() - 2 * 86400000), categoryId: 'cat-food', category: { name: 'Food & Dining' } },
      // Temporal 24h duplicate charge
      { id: 't-dup-1', type: 'EXPENSE', amount: 250, currency: 'MVR', payee: 'Netflix', date: new Date(now.getTime() - 3600 * 1000 * 5), categoryId: 'cat-ent', category: { name: 'Entertainment' } },
      { id: 't-dup-2', type: 'EXPENSE', amount: 250, currency: 'MVR', payee: 'Netflix', date: new Date(now.getTime() - 3600 * 1000 * 2), categoryId: 'cat-ent', category: { name: 'Entertainment' } },
    ];

    const anomalies = detectSpendingAnomalies(txs, 15.42);
    assert.ok(anomalies.length >= 2);
    assert.equal(
      anomalies.some((a) => a.type === 'POTENTIAL_DUPLICATE' && a.payee === 'Netflix'),
      true
    );
    assert.equal(
      anomalies.some((a) => a.type === 'STATISTICAL_OUTLIER' && a.transactionId === 't-outlier'),
      true
    );
  });

  it('4. Holt-Winters Forecaster generates 30-day timeline with 90% confidence intervals and budget exhaustion projections', () => {
    const now = new Date();
    const txs = Array.from({ length: 20 }).map((_, idx) => ({
      type: 'EXPENSE',
      amount: 150 + (idx % 5) * 20,
      currency: 'MVR',
      date: new Date(now.getTime() - idx * 86400000),
      isRecurring: false,
      categoryId: 'cat-food',
    }));

    const result = forecastCashflowHoltWinters({
      currentBalanceMvr: 25000,
      transactions: txs,
      bills: [
        {
          name: 'Dhiraagu Fibre',
          amount: 850,
          frequency: 'MONTHLY',
          dueDate: new Date(now.getTime() + 5 * 86400000),
          status: 'UPCOMING',
        },
      ],
      recurringTransactions: [],
      budgets: [
        {
          categoryId: 'cat-food',
          amount: 2000,
          category: { name: 'Food & Dining' },
        },
      ],
      rate: 15.42,
    });

    assert.equal(result.currentBalanceMvr, 25000);
    assert.equal(result.timeline.length, 38); // 7 historical + today + 30 future days
    assert.ok(result.confidence90RangeMvr[0] <= result.projected30DayBalanceMvr);
    assert.ok(result.confidence90RangeMvr[1] >= result.projected30DayBalanceMvr);
    assert.ok(result.scheduledBillsNext30DaysMvr >= 850);
    assert.equal(result.categoryExhaustionForecasts.length, 1);
  });

  it('5. Automatic Recurring Subscription Discovery detects periodic merchants and excludes already-tracked bills', () => {
    const txs = [
      // Untracked monthly subscription (~30 days apart)
      { type: 'EXPENSE', amount: 154, currency: 'MVR', payee: 'Spotify Premium', date: new Date('2026-01-05'), categoryId: 'cat-ent', accountId: 'acc-1', category: { name: 'Entertainment' } },
      { type: 'EXPENSE', amount: 154, currency: 'MVR', payee: 'Spotify Premium', date: new Date('2026-02-05'), categoryId: 'cat-ent', accountId: 'acc-1', category: { name: 'Entertainment' } },
      { type: 'EXPENSE', amount: 154, currency: 'MVR', payee: 'Spotify Premium', date: new Date('2026-03-07'), categoryId: 'cat-ent', accountId: 'acc-1', category: { name: 'Entertainment' } },
      // Already tracked bill (should be filtered out)
      { type: 'EXPENSE', amount: 850, currency: 'MVR', payee: 'Dhiraagu Fibre', date: new Date('2026-01-10'), categoryId: 'cat-bills', accountId: 'acc-1', category: { name: 'Bills & Utilities' } },
      { type: 'EXPENSE', amount: 850, currency: 'MVR', payee: 'Dhiraagu Fibre', date: new Date('2026-02-10'), categoryId: 'cat-bills', accountId: 'acc-1', category: { name: 'Bills & Utilities' } },
    ];

    const discovered = discoverRecurringSubscriptions(
      txs,
      [{ name: 'Dhiraagu Fibre' }],
      []
    );

    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].merchantName, 'Spotify Premium');
    assert.equal(discovered[0].frequency, 'MONTHLY');
    assert.equal(discovered[0].averageAmount, 154);
    assert.ok(discovered[0].confidence > 0.6);
  });
});
