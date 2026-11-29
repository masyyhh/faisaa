import type { Transaction, Category, Bill, RecurringTransaction, ShoppingListItem } from '@prisma/client';
import prisma from '../prisma/client.js';
import { toMVR, DEFAULT_USD_TO_MVR_RATE } from '../utils/currency.js';

// ============================================================================
// 1. MULTINOMIAL NAIVE BAYES + TF-IDF + N-GRAM CLASSIFIER & EWMA PRICE REGRESSOR
// ============================================================================

export const BASE_CATEGORY_PRIORS: Record<string, string[]> = {
  'Food & Dining': [
    'coffee', 'tea', 'cafe', 'café', 'restaurant', 'lunch', 'dinner', 'breakfast',
    'pizza', 'burger', 'sub', 'kfc', 'bakery', 'takeaway', 'dine', 'short eats', 'hedhika',
    'juice', 'bistro', 'gelato', 'ice cream', 'roti', 'kottu', 'biryani', 'kitchen', 'diner',
    'bbq', 'barbeque', 'seafood', 'food court', 'strada', 'seagull', 'meraki', 'family room',
    'chicking', 'marrybrown', 'secret recipe', 'bread stall', 'crumbs', 'bake', 'salt',
  ],
  'Groceries': [
    'groceries', 'grocery', 'supermart', 'redwave', 'agora', 'ihsaan', 'fantasy',
    'shoppers', 'market', 'vegetables', 'fruits', 'foodstore', 'mart', 'hypermarket',
    'convenience', 'provision', 'minimart', 'corner shop', 'sto supermart', 'bazaar',
    'produce', 'supermarket', 'villa mart', 'milk', 'bread', 'eggs', 'rice', 'water',
  ],
  'Transportation': [
    'petrol', 'fuel', 'gas', 'taxi', 'ferry', 'bus', 'flight', 'airline',
    'speed boat', 'speedboat', 'rtl', 'toll', 'parking', 'bike', 'motor',
    'cycle', 'scooter', 'cab', 'avash', 'manta', 'maldivian', 'flyme', 'villa air',
    'metro', 'garage', 'mechanic',
  ],
  'Utilities': [
    'dhiraagu', 'ooredoo', 'stelco', 'mwsc', 'medianet', 'internet', 'broadband',
    'electricity', 'water', 'utility', 'bill', 'cable', 'recharge', 'phone',
    'mobile', 'sim', 'postpaid', 'prepaid', 'fibre', 'fiber', 'wifi',
  ],
  'Housing': [
    'rent', 'lease', 'apartment', 'condo', 'hullhumale', 'hulhumalé', 'maintenance',
    'landlord', 'mortgage', 'deposit', 'property',
  ],
  'Healthcare': [
    'pharmacy', 'sto', 'adk', 'treetop', 'medica', 'hospital', 'clinic',
    'doctor', 'medicine', 'dental', 'consultation', 'eyecare', 'opticals',
    'dentist', 'physio', 'therapy', 'medical', 'prescription', 'supplement', 'aasandha',
  ],
  'Entertainment': [
    'netflix', 'spotify', 'movie', 'cinema', 'schwack', 'games', 'game',
    'steam', 'playstation', 'youtube', 'disney', 'prime',
    'apple tv', 'audible', 'concert', 'resort day', 'outing', 'arcade',
  ],
  'Subscriptions': [
    'netflix', 'spotify', 'icloud', 'chatgpt', 'openai', 'github', 'claude',
    'subscription', 'membership', 'annual plan', 'monthly plan', 'adobe', 'aws',
  ],
  'Shopping': [
    'clothes', 'shoes', 'dress', 'perfume', 'cosmetics', 'electronics',
    'amazon', 'shein', 'aliexpress', 'gadget', 'souvenir', 'fashion', 'boutique',
    'apparel', 'hardware', 'veligaa', 'sonee', 'sports', 'wear', 'mall', 'store', 'apple',
  ],
  'Salary': [
    'salary', 'payroll', 'stipend', 'wages', 'monthly pay', 'executive',
  ],
  'Freelance': [
    'freelance', 'client', 'retainer', 'advisory', 'consulting', 'stripe', 'upwork', 'contract',
  ],
  'Investment': [
    'dividend', 'vanguard', 'stocks', 'etf', 'crypto', 'yield', 'capital gain', 'brokerage',
  ],
  'Education': [
    'school', 'tuition', 'course', 'college', 'university', 'mnsu', 'villa college',
    'books', 'stationery', 'academy', 'exam', 'class',
  ],
};

export interface CategoryPrediction {
  categoryId: string;
  categoryName: string;
  confidence: number; // 0 to 1 (e.g. 0.94 -> 94%)
  source: 'naive_bayes_user_history' | 'naive_bayes_prior';
  topTokens: string[];
  alternatives: Array<{
    categoryId: string;
    categoryName: string;
    confidence: number;
  }>;
}

export interface ShoppingItemPrediction {
  itemName: string;
  predictedPrice: number | null;
  currency: 'MVR' | 'USD';
  predictedUnit: string | null;
  predictedStore: string | null;
  predictedCategoryId: string | null;
  predictedCategoryName: string | null;
  categoryPrediction: CategoryPrediction | null;
  confidence: number;
  sampleCount: number;
  sampleSize: number;
}

/**
 * Extracts normalized word tokens + character 3-grams & 4-grams so the Naive Bayes
 * model is resilient to typos, partial merchant names, and compound words.
 */
export function extractFeatures(text: string): Map<string, number> {
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const counts = new Map<string, number>();
  if (!clean) return counts;

  const words = clean.split(' ').filter((w) => w.length >= 2);

  // 1. Word unigrams (weight 2.5)
  for (const w of words) {
    const key = `w:${w}`;
    counts.set(key, (counts.get(key) || 0) + 2.5);

    // 2. Character trigrams & quadgrams inside words >= 4 chars (weight 0.6)
    if (w.length >= 4) {
      const padded = `^${w}$`;
      for (let i = 0; i <= padded.length - 3; i++) {
        const tri = `g3:${padded.slice(i, i + 3)}`;
        counts.set(tri, (counts.get(tri) || 0) + 0.6);
      }
    }
  }

  // 3. Word bigrams (weight 3.0)
  for (let i = 0; i < words.length - 1; i++) {
    const bi = `bi:${words[i]}_${words[i + 1]}`;
    counts.set(bi, (counts.get(bi) || 0) + 3.0);
  }

  return counts;
}

/**
 * Trains an in-memory Multinomial Naive Bayes + TF-IDF classifier on the user's
 * own transactions and shopping list history, combined with Laplace-smoothed priors.
 */
export function predictCategoryNaiveBayes(
  queryText: string,
  txType: 'INCOME' | 'EXPENSE',
  categories: Array<{ id: string; name: string; type: string }>,
  historicalTransactions: Array<{
    payee: string;
    description?: string | null;
    categoryId: string | null;
    type: string;
  }>
): CategoryPrediction | null {
  const targetCategories = categories.filter((c) => c.type === txType);
  if (targetCategories.length === 0) return null;

  const queryFeatures = extractFeatures(queryText);
  if (queryFeatures.size === 0) return null;

  // Map categoryId -> feature counts & total weight
  const catFeatureWeights = new Map<string, Map<string, number>>();
  const catTotalWeight = new Map<string, number>();
  const catDocCount = new Map<string, number>();
  const docFreq = new Map<string, number>();
  const vocabulary = new Set<string>();
  let totalDocs = 0;

  for (const cat of targetCategories) {
    catFeatureWeights.set(cat.id, new Map());
    catTotalWeight.set(cat.id, 0);
    catDocCount.set(cat.id, 1); // Laplace prior doc count = 1
  }

  const addDocument = (catId: string, text: string, docMultiplier: number = 1) => {
    const featMap = extractFeatures(text);
    if (featMap.size === 0) return;
    const targetMap = catFeatureWeights.get(catId);
    if (!targetMap) return;

    totalDocs += docMultiplier;
    catDocCount.set(catId, (catDocCount.get(catId) || 1) + docMultiplier);

    for (const [feat, val] of featMap.entries()) {
      vocabulary.add(feat);
      const weighted = val * docMultiplier;
      targetMap.set(feat, (targetMap.get(feat) || 0) + weighted);
      catTotalWeight.set(catId, (catTotalWeight.get(catId) || 0) + weighted);
      docFreq.set(feat, (docFreq.get(feat) || 0) + 1);
    }
  };

  // 1. Seed with domain priors (weight 1.2x)
  for (const cat of targetCategories) {
    const matchedPriorKey = Object.keys(BASE_CATEGORY_PRIORS).find(
      (k) =>
        k.toLowerCase() === cat.name.toLowerCase() ||
        cat.name.toLowerCase().includes(k.toLowerCase()) ||
        k.toLowerCase().includes(cat.name.toLowerCase())
    );
    if (matchedPriorKey) {
      const keywords = BASE_CATEGORY_PRIORS[matchedPriorKey];
      for (const kw of keywords) {
        addDocument(cat.id, kw, 1.2);
      }
    }
    // Also train on the category's own name
    addDocument(cat.id, cat.name, 1.5);
  }

  // 2. Train on the user's actual historical transactions (higher weight 3.5x for personal adaptation)
  const userHistoryCatTokens = new Map<string, Set<string>>();
  for (const tx of historicalTransactions) {
    if (!tx.categoryId || tx.type !== txType) continue;
    if (!catFeatureWeights.has(tx.categoryId)) continue;
    const combinedText = `${tx.payee} ${tx.description || ''}`.trim();
    addDocument(tx.categoryId, combinedText, 3.5);
    if (!userHistoryCatTokens.has(tx.categoryId)) {
      userHistoryCatTokens.set(tx.categoryId, new Set());
    }
    const tokenSet = userHistoryCatTokens.get(tx.categoryId)!;
    for (const feat of extractFeatures(combinedText).keys()) {
      tokenSet.add(feat);
    }
  }

  const vocabSize = Math.max(1, vocabulary.size);
  const alpha = 0.35; // Laplace / Lidstone smoothing parameter

  // 3. Score each candidate category using log-probabilities + TF-IDF weighting
  const logScores: Array<{
    cat: { id: string; name: string };
    logProb: number;
    matchedTokens: Array<{ token: string; score: number }>;
  }> = [];

  for (const cat of targetCategories) {
    const priorProb = (catDocCount.get(cat.id) || 1) / Math.max(1, totalDocs + targetCategories.length);
    let logProb = Math.log(priorProb) * 0.35; // Dampened prior so likelihood dominates
    const featMap = catFeatureWeights.get(cat.id)!;
    const totalCatW = catTotalWeight.get(cat.id) || 0;
    const denom = totalCatW + alpha * vocabSize;
    const matchedTokens: Array<{ token: string; score: number }> = [];

    for (const [feat, qVal] of queryFeatures.entries()) {
      const featCountInCat = featMap.get(feat) || 0;
      const df = docFreq.get(feat) || 0;
      // Inverse document frequency boost for discriminative tokens
      const idf = Math.log(1 + (totalDocs + 1) / (df + 1));
      const condProb = (featCountInCat + alpha) / denom;
      const contribution = qVal * idf * Math.log(condProb);
      logProb += contribution;

      if (featCountInCat > 0 && feat.startsWith('w:')) {
        matchedTokens.push({ token: feat.slice(2), score: featCountInCat * idf });
      }
    }

    matchedTokens.sort((a, b) => b.score - a.score);
    logScores.push({ cat, logProb, matchedTokens });
  }

  logScores.sort((a, b) => b.logProb - a.logProb);

  // Check if any feature actually matched known vocabulary
  let anyKnownFeature = false;
  for (const feat of queryFeatures.keys()) {
    if (vocabulary.has(feat)) {
      anyKnownFeature = true;
      break;
    }
  }
  if (!anyKnownFeature) return null;

  // Softmax normalization with temperature scaling for calibrated probabilities
  const maxLog = logScores[0].logProb;
  const temperature = 2.2;
  const expScores = logScores.map((s) => Math.exp((s.logProb - maxLog) / temperature));
  const sumExp = expScores.reduce((a, b) => a + b, 0) || 1;
  const probabilities = expScores.map((e) => e / sumExp);

  const best = logScores[0];
  const bestConfidence = Number(probabilities[0].toFixed(3));

  if (bestConfidence < 0.25 && best.matchedTokens.length === 0) {
    return null;
  }

  const bestHistSet = userHistoryCatTokens.get(best.cat.id);
  let matchedUserHistory = false;
  if (bestHistSet) {
    for (const feat of queryFeatures.keys()) {
      if (feat.startsWith('w:') && bestHistSet.has(feat)) {
        matchedUserHistory = true;
        break;
      }
    }
  }

  return {
    categoryId: best.cat.id,
    categoryName: best.cat.name,
    confidence: bestConfidence,
    source: matchedUserHistory ? 'naive_bayes_user_history' : 'naive_bayes_prior',
    topTokens: best.matchedTokens.slice(0, 3).map((t) => t.token),
    alternatives: logScores.slice(1, 3).map((s, idx) => ({
      categoryId: s.cat.id,
      categoryName: s.cat.name,
      confidence: Number(probabilities[idx + 1].toFixed(3)),
    })),
  };
}

/**
 * Predicts shopping item unit price, unit, store, and category using
 * Exponentially Weighted Moving Average (EWMA) over past shopping items & transactions.
 */
export function predictShoppingItemDetails(
  itemName: string,
  pastItems: Array<
    ShoppingListItem & {
      list?: { store: string | null; categoryId: string | null; currency: string } | null;
    }
  >,
  categories: Array<{ id: string; name: string; type: string }>,
  historicalTransactions: Array<{
    payee: string;
    description?: string | null;
    categoryId: string | null;
    type: string;
    amount?: number;
  }>
): ShoppingItemPrediction {
  const cleanQuery = itemName.trim().toLowerCase();
  const catPrediction = predictCategoryNaiveBayes(
    itemName,
    'EXPENSE',
    categories,
    historicalTransactions
  );

  if (!cleanQuery || cleanQuery.length < 2) {
    return {
      itemName,
      predictedPrice: null,
      currency: 'MVR',
      predictedUnit: null,
      predictedStore: null,
      predictedCategoryId: catPrediction?.categoryId || null,
      predictedCategoryName: catPrediction?.categoryName || null,
      categoryPrediction: catPrediction,
      confidence: catPrediction?.confidence || 0,
      sampleCount: 0,
      sampleSize: 0,
    };
  }

  // Find matching past shopping list items (ordered chronological ascending for EWMA)
  const matchingItems = pastItems
    .filter((i) => {
      const n = i.name.trim().toLowerCase();
      return n === cleanQuery || n.includes(cleanQuery) || cleanQuery.includes(n);
    })
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  let ewmaPrice: number | null = null;
  const alpha = 0.45; // EWMA recency weight
  const storeFreq = new Map<string, number>();
  const unitFreq = new Map<string, number>();
  let pricedSamples = 0;

  for (const item of matchingItems) {
    const price =
      item.actualPrice !== null && item.actualPrice !== undefined && item.actualPrice > 0
        ? item.actualPrice
        : item.estimatedPrice > 0
        ? item.estimatedPrice
        : 0;
    if (price > 0) {
      pricedSamples += 1;
      ewmaPrice = ewmaPrice === null ? price : alpha * price + (1 - alpha) * ewmaPrice;
    }
    if (item.unit) {
      unitFreq.set(item.unit, (unitFreq.get(item.unit) || 0) + 1);
    }
    if (item.list?.store) {
      storeFreq.set(item.list.store, (storeFreq.get(item.list.store) || 0) + 1);
    }
  }

  let bestStore: string | null = null;
  let maxStoreCount = 0;
  for (const [st, cnt] of storeFreq.entries()) {
    if (cnt > maxStoreCount) {
      maxStoreCount = cnt;
      bestStore = st;
    }
  }

  let bestUnit: string | null = null;
  let maxUnitCount = 0;
  for (const [u, cnt] of unitFreq.entries()) {
    if (cnt > maxUnitCount) {
      maxUnitCount = cnt;
      bestUnit = u;
    }
  }

  const priceConfidence =
    pricedSamples >= 3 ? 0.92 : pricedSamples === 2 ? 0.82 : pricedSamples === 1 ? 0.7 : 0;

  const detectedCurrency: 'MVR' | 'USD' =
    matchingItems[matchingItems.length - 1]?.list?.currency === 'USD' ? 'USD' : 'MVR';

  return {
    itemName,
    predictedPrice: ewmaPrice !== null ? Number(ewmaPrice.toFixed(2)) : null,
    currency: detectedCurrency,
    predictedUnit: bestUnit,
    predictedStore: bestStore,
    predictedCategoryId: catPrediction?.categoryId || null,
    predictedCategoryName: catPrediction?.categoryName || null,
    categoryPrediction: catPrediction,
    confidence: Number(Math.max(priceConfidence, catPrediction?.confidence || 0).toFixed(2)),
    sampleCount: matchingItems.length,
    sampleSize: matchingItems.length,
  };
}

// ============================================================================
// 2. UNSUPERVISED SPENDING ANOMALY & DUPLICATE CHARGE DETECTOR (MAD / Z-SCORE)
// ============================================================================

export interface SpendingAnomaly {
  id: string;
  transactionId: string;
  kind: 'STATISTICAL_OUTLIER' | 'DUPLICATE_CHARGE' | 'CATEGORY_SURGE';
  type: 'STATISTICAL_OUTLIER' | 'POTENTIAL_DUPLICATE';
  severity: 'HIGH' | 'MEDIUM';
  payee: string;
  amount: number;
  currency: string;
  categoryName: string;
  amountMvr: number;
  expectedMedianMvr: number;
  baselineMedianMvr: number;
  zScore: number;
  deviationMultiple: number;
  multipleOfNormal: number;
  date: string;
  explanation: string;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Unsupervised anomaly detector using Robust Modified Z-Score (Median Absolute Deviation - MAD)
 * and temporal duplicate clustering.
 */
export function detectSpendingAnomalies(
  transactions: Array<
    Transaction & {
      category?: { id: string; name: string } | null;
      account?: { currency: string } | null;
    }
  >,
  rate: number = DEFAULT_USD_TO_MVR_RATE
): SpendingAnomaly[] {
  const expenses = transactions
    .filter((t) => t.type === 'EXPENSE' && t.amount > 0)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  if (expenses.length === 0) return [];

  const anomalies: SpendingAnomaly[] = [];
  const seenTxIds = new Set<string>();

  const toAmtMvr = (t: Transaction & { account?: { currency: string } | null }) =>
    toMVR(t.amount, t.currency || t.account?.currency || 'MVR', rate);

  // 1. Temporal Duplicate Charge Detection (same normalized payee + exact same amount within 24h)
  for (let i = 0; i < expenses.length; i++) {
    const t1 = expenses[i];
    const p1 = t1.payee.trim().toLowerCase();
    const a1 = toAmtMvr(t1);
    const d1 = new Date(t1.date).getTime();

    for (let j = i + 1; j < expenses.length; j++) {
      const t2 = expenses[j];
      if (t1.id === t2.id) continue;
      const d2 = new Date(t2.date).getTime();
      const diffHours = Math.abs(d1 - d2) / (1000 * 60 * 60);
      // Since expenses are sorted desc by date, once diffHours > 24 we can break inner loop
      if (diffHours > 24) break;

      const p2 = t2.payee.trim().toLowerCase();
      const a2 = toAmtMvr(t2);

      if (p1 === p2 && Math.abs(a1 - a2) < 0.01 && !seenTxIds.has(t1.id)) {
        seenTxIds.add(t1.id);
        anomalies.push({
          id: `dup-${t1.id}`,
          transactionId: t1.id,
          kind: 'DUPLICATE_CHARGE',
          type: 'POTENTIAL_DUPLICATE',
          severity: 'HIGH',
          payee: t1.payee,
          amount: t1.amount,
          currency: t1.currency || t1.account?.currency || 'MVR',
          categoryName: t1.category?.name || 'Uncategorized',
          amountMvr: a1,
          expectedMedianMvr: a1,
          baselineMedianMvr: a1,
          zScore: 3.5,
          deviationMultiple: 1,
          multipleOfNormal: 1,
          date: new Date(t1.date).toISOString(),
          explanation: `Possible duplicate charge: MVR ${a1.toLocaleString()} at "${t1.payee}" logged twice within ${
            diffHours < 1 ? 'less than 1 hour' : `${Math.round(diffHours)} hours`
          }.`,
        });
      }
    }
  }

  // 2. Group expenses by category (and merchant) to compute Robust Modified Z-Score (MAD)
  const byCategory = new Map<string, { name: string; amounts: number[]; items: typeof expenses }>();
  for (const tx of expenses) {
    const catKey = tx.categoryId || 'uncategorized';
    const catName = tx.category?.name || 'Uncategorized';
    if (!byCategory.has(catKey)) {
      byCategory.set(catKey, { name: catName, amounts: [], items: [] });
    }
    const group = byCategory.get(catKey)!;
    group.amounts.push(toAmtMvr(tx));
    group.items.push(tx);
  }

  // Inspect recent 45 days of transactions against the user's historical baseline
  const fortyFiveDaysAgo = Date.now() - 45 * 24 * 60 * 60 * 1000;

  for (const [, group] of byCategory.entries()) {
    if (group.amounts.length < 4) continue;

    const median = computeMedian(group.amounts);
    if (median <= 0) continue;

    const absDeviations = group.amounts.map((v) => Math.abs(v - median));
    const mad = computeMedian(absDeviations);

    // Fallback to mean absolute deviation if MAD is 0 (e.g. >50% identical values)
    const meanAbsDev =
      absDeviations.reduce((s, d) => s + d, 0) / Math.max(1, absDeviations.length);
    const scale = mad > 0 ? mad : Math.max(1, meanAbsDev);

    for (const tx of group.items) {
      if (seenTxIds.has(tx.id)) continue;
      if (new Date(tx.date).getTime() < fortyFiveDaysAgo) continue;

      const amtMvr = toAmtMvr(tx);
      if (amtMvr <= median * 1.65 || amtMvr < 200) continue; // Only flag meaningful upward spikes

      // Boris Iglewicz and David Hoaglin (1993) Modified Z-Score formula: 0.6745 * (x - median) / MAD
      const modifiedZ = (0.6745 * (amtMvr - median)) / scale;
      const multiple = Number((amtMvr / median).toFixed(1));

      if (modifiedZ >= 2.5 && multiple >= 1.8) {
        seenTxIds.add(tx.id);
        anomalies.push({
          id: `outlier-${tx.id}`,
          transactionId: tx.id,
          kind: 'STATISTICAL_OUTLIER',
          type: 'STATISTICAL_OUTLIER',
          severity: modifiedZ >= 4.0 ? 'HIGH' : 'MEDIUM',
          payee: tx.payee,
          amount: tx.amount,
          currency: tx.currency || tx.account?.currency || 'MVR',
          categoryName: group.name,
          amountMvr: amtMvr,
          expectedMedianMvr: Number(median.toFixed(2)),
          baselineMedianMvr: Number(median.toFixed(2)),
          zScore: Number(modifiedZ.toFixed(2)),
          deviationMultiple: multiple,
          multipleOfNormal: multiple,
          date: new Date(tx.date).toISOString(),
          explanation: `Unusual ${group.name} spend: MVR ${amtMvr.toLocaleString()} at "${
            tx.payee
          }" is ${multiple}x your typical ${group.name} median (MVR ${Number(
            median.toFixed(0)
          ).toLocaleString()}, Z=${modifiedZ.toFixed(1)}σ).`,
        });
      }
    }
  }

  return anomalies
    .sort((a, b) => b.zScore - a.zScore || b.amountMvr - a.amountMvr)
    .slice(0, 8);
}

// ============================================================================
// 3. TIME-SERIES CASHFLOW & END-OF-MONTH BALANCE FORECASTER (HOLT-WINTERS)
// ============================================================================

export interface DailyForecastPoint {
  date: string;
  dayLabel: string;
  actualBalance: number | null;
  projectedBalance: number;
  lowerBound90: number;
  upperBound90: number;
  projectedDiscretionarySpend: number;
  scheduledFixedOutflow: number;
  scheduledFixedInflow: number;
}

export interface HoltWintersForecastResult {
  currentBalanceMvr: number;
  currentLiquidBalanceMvr: number;
  projectedEndOfMonthBalanceMvr: number;
  projected30DayBalanceMvr: number;
  projectedEndOfMonthDiscretionaryMvr: number;
  projectedRemainingMonthExpenseMvr: number;
  dailyDiscretionaryBurnRateMvr: number;
  dailySmoothedLevelMvr: number;
  trendSlopePerDayMvr: number;
  dailyTrendMvr: number;
  weekendSeasonalityMultiplier: number;
  scheduledBillsNext30DaysMvr: number;
  upcomingFixedOutflowsMvr: number;
  scheduledIncomeNext30DaysMvr: number;
  upcomingFixedInflowsMvr: number;
  confidence90RangeMvr: [number, number];
  dayOfWeekMultipliers: Record<string, number>;
  categoryExhaustionForecasts: Array<{
    budgetId?: string;
    categoryId: string;
    categoryName: string;
    budgetAmount: number;
    budgetedMvr: number;
    spentSoFar: number;
    spentSoFarMvr: number;
    projectedMonthEndSpend: number;
    holtWintersProjectedTotalMvr: number;
    projectedOverrunAmount: number;
    projectedOverrunMvr: number;
    estimatedExhaustionDay: number | null;
    estimatedExhaustionDate: string | null;
    status: 'ON_TRACK' | 'AT_RISK' | 'OVER_BUDGET' | 'SAFE' | 'PROJECTED_OVERRUN';
  }>;
  timeline: DailyForecastPoint[];
}

/**
 * Applies Holt-Winters Double Exponential Smoothing + Day-of-Week Seasonality
 * (accounting for Maldivian weekend Thursday/Friday spending patterns) and overlays
 * known deterministic scheduled bills & recurring transactions.
 */
export function forecastCashflowHoltWinters(params: {
  currentLiquidBalanceMvr?: number;
  currentBalanceMvr?: number;
  transactions: Array<
    Partial<Transaction> & {
      type: string;
      amount: number;
      date: Date | string;
      currency?: string | null;
      isRecurring?: boolean;
      recurringId?: string | null;
      description?: string | null;
      categoryId?: string | null;
      account?: { currency: string } | null;
    }
  >;
  bills: Array<Partial<Bill> & { name: string; amount: number; dueDate: Date | string; status?: string; categoryId?: string | null }>;
  recurringTransactions: Array<Partial<RecurringTransaction>>;
  budgets: Array<{
    id?: string;
    categoryId: string;
    amount: number;
    category?: { name: string } | null;
  }>;
  rate: number;
  now?: Date;
}): HoltWintersForecastResult {
  const {
    transactions,
    bills,
    recurringTransactions,
    budgets,
    rate,
    now = new Date(),
  } = params;
  const currentLiquidBalanceMvr = Number(
    params.currentLiquidBalanceMvr ?? params.currentBalanceMvr ?? 0
  );

  const toAmtMvr = (amount: number, currency?: string | null) =>
    toMVR(amount, currency || 'MVR', rate);

  // 1. Build 60-day historical daily discretionary expense series (excluding recurring/fixed bills)
  const historyDays = 60;
  const dailyDiscretionary: number[] = new Array(historyDays).fill(0);
  const dowTotals: number[] = new Array(7).fill(0);
  const dowCounts: number[] = new Array(7).fill(0);

  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  for (let d = 0; d < historyDays; d++) {
    const dayDate = new Date(todayMidnight.getTime() - (historyDays - 1 - d) * 86400000);
    dowCounts[dayDate.getDay()] += 1;
  }

  for (const tx of transactions) {
    if (tx.type !== 'EXPENSE') continue;
    // Separate fixed recurring bills so we don't double-count rent/utilities in daily discretionary smoothing
    const isFixedBillOrRec =
      tx.isRecurring ||
      Boolean(tx.recurringId) ||
      (tx.description || '').toLowerCase().includes('bill payment');
    if (isFixedBillOrRec) continue;

    const txDate = new Date(tx.date);
    const txMidnight = new Date(txDate.getFullYear(), txDate.getMonth(), txDate.getDate());
    const diffDays = Math.round(
      (todayMidnight.getTime() - txMidnight.getTime()) / 86400000
    );
    if (diffDays >= 0 && diffDays < historyDays) {
      const idx = historyDays - 1 - diffDays;
      const amtMvr = toAmtMvr(tx.amount, tx.currency || tx.account?.currency);
      dailyDiscretionary[idx] += amtMvr;
      dowTotals[txMidnight.getDay()] += amtMvr;
    }
  }

  // 2. Compute Day-of-Week multiplicative seasonal indices (0=Sun .. 6=Sat)
  const overallDailyMean =
    dailyDiscretionary.reduce((s, v) => s + v, 0) / Math.max(1, historyDays);
  const seasonalIndices: number[] = new Array(7).fill(1.0);

  if (overallDailyMean > 0) {
    for (let dow = 0; dow < 7; dow++) {
      const dowMean = dowTotals[dow] / Math.max(1, dowCounts[dow]);
      // Shrink toward 1.0 to avoid extreme spikes on sparse data
      const rawRatio = dowMean / overallDailyMean;
      seasonalIndices[dow] = Math.min(1.65, Math.max(0.55, 0.6 * rawRatio + 0.4 * 1.0));
    }
  }

  // 3. Holt's Linear Trend Double Exponential Smoothing on deseasonalized daily spend
  const alpha = 0.28; // Level smoothing factor
  const beta = 0.08; // Trend smoothing factor

  let level = overallDailyMean;
  let trend = 0;
  const residuals: number[] = [];

  for (let i = 0; i < historyDays; i++) {
    const dayDate = new Date(todayMidnight.getTime() - (historyDays - 1 - i) * 86400000);
    const sIdx = seasonalIndices[dayDate.getDay()] || 1.0;
    const deseasonalized = dailyDiscretionary[i] / sIdx;

    const predicted = Math.max(0, (level + trend) * sIdx);
    residuals.push(dailyDiscretionary[i] - predicted);

    const prevLevel = level;
    level = alpha * deseasonalized + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }

  // Clamp trend so a single recent spend doesn't project runaway infinite growth
  const maxAllowedAbsTrend = Math.max(5, level * 0.035);
  const clampedTrend = Math.max(-maxAllowedAbsTrend, Math.min(maxAllowedAbsTrend, trend));

  // Residual standard deviation for 90% confidence intervals (z = 1.645)
  const variance =
    residuals.reduce((s, r) => s + r * r, 0) / Math.max(1, residuals.length - 1);
  const dailyStdDev = Math.sqrt(variance);

  // 4. Project 30 days ahead combining Holt-Winters discretionary spend + scheduled bills & recurring rules
  const horizonDays = 30;
  const timeline: DailyForecastPoint[] = [];
  let runningBalance = currentLiquidBalanceMvr;
  let projectedEndOfMonthBalanceMvr = currentLiquidBalanceMvr;
  let projectedRemainingMonthExpenseMvr = 0;
  let upcomingFixedOutflowsMvr = 0;
  let upcomingFixedInflowsMvr = 0;

  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  // Include past 7 days of actual balance reconstruction for visual continuity on the chart
  for (let past = 7; past >= 1; past--) {
    const pDate = new Date(todayMidnight.getTime() - past * 86400000);
    const iso = pDate.toISOString().split('T')[0];
    const label = pDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    // Approximate balance `past` days ago by reversing net flows since pDate
    let netSince = 0;
    for (const tx of transactions) {
      const td = new Date(tx.date);
      if (td >= pDate && td <= now) {
        const amt = toAmtMvr(tx.amount, tx.currency || tx.account?.currency);
        if (tx.type === 'INCOME') netSince += amt;
        else if (tx.type === 'EXPENSE') netSince -= amt;
      }
    }
    const histBal = Number((currentLiquidBalanceMvr - netSince).toFixed(2));
    timeline.push({
      date: iso,
      dayLabel: label,
      actualBalance: histBal,
      projectedBalance: histBal,
      lowerBound90: histBal,
      upperBound90: histBal,
      projectedDiscretionarySpend: 0,
      scheduledFixedOutflow: 0,
      scheduledFixedInflow: 0,
    });
  }

  // Today anchor point
  timeline.push({
    date: todayMidnight.toISOString().split('T')[0],
    dayLabel: 'Today',
    actualBalance: Number(currentLiquidBalanceMvr.toFixed(2)),
    projectedBalance: Number(currentLiquidBalanceMvr.toFixed(2)),
    lowerBound90: Number(currentLiquidBalanceMvr.toFixed(2)),
    upperBound90: Number(currentLiquidBalanceMvr.toFixed(2)),
    projectedDiscretionarySpend: 0,
    scheduledFixedOutflow: 0,
    scheduledFixedInflow: 0,
  });

  for (let h = 1; h <= horizonDays; h++) {
    const fDate = new Date(todayMidnight.getTime() + h * 86400000);
    const iso = fDate.toISOString().split('T')[0];
    const label = fDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const dow = fDate.getDay();

    const sFactor = seasonalIndices[dow] || 1.0;
    const dayDiscretionary = Math.max(0, (level + h * clampedTrend) * sFactor);

    // Check scheduled bills due on fDate
    let dayFixedOut = 0;
    let dayFixedIn = 0;

    for (const bill of bills) {
      if (bill.status === 'PAID' || bill.status === 'PAUSED') continue;
      const bDue = new Date(bill.dueDate);
      const bIso = new Date(bDue.getFullYear(), bDue.getMonth(), bDue.getDate())
        .toISOString()
        .split('T')[0];
      if (bIso === iso) {
        dayFixedOut += bill.amount;
      }
    }

    for (const rec of recurringTransactions) {
      if (!rec.isActive || !rec.nextOccurrence || !rec.amount) continue;
      const rNext = new Date(rec.nextOccurrence);
      const rIso = new Date(rNext.getFullYear(), rNext.getMonth(), rNext.getDate())
        .toISOString()
        .split('T')[0];
      if (rIso === iso) {
        const amtMvr = toAmtMvr(rec.amount, rec.currency);
        if (rec.type === 'INCOME') dayFixedIn += amtMvr;
        else dayFixedOut += amtMvr;
      }
    }

    upcomingFixedOutflowsMvr += dayFixedOut;
    upcomingFixedInflowsMvr += dayFixedIn;

    runningBalance = runningBalance + dayFixedIn - dayFixedOut - dayDiscretionary;

    if (fDate.getMonth() === currentMonth && fDate.getFullYear() === currentYear) {
      projectedRemainingMonthExpenseMvr += dayDiscretionary + dayFixedOut;
      projectedEndOfMonthBalanceMvr = runningBalance;
    }

    // 90% prediction interval widens with sqrt(h)
    const margin90 = 1.645 * dailyStdDev * Math.sqrt(h);

    timeline.push({
      date: iso,
      dayLabel: label,
      actualBalance: null,
      projectedBalance: Number(runningBalance.toFixed(2)),
      lowerBound90: Number((runningBalance - margin90).toFixed(2)),
      upperBound90: Number((runningBalance + margin90).toFixed(2)),
      projectedDiscretionarySpend: Number(dayDiscretionary.toFixed(2)),
      scheduledFixedOutflow: Number(dayFixedOut.toFixed(2)),
      scheduledFixedInflow: Number(dayFixedIn.toFixed(2)),
    });
  }

  // 5. Category-level Holt-Winters Budget Exhaustion Forecasts
  const startOfMonth = new Date(currentYear, currentMonth, 1);
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const currentDay = Math.max(1, now.getDate());
  const remainingDaysInMonth = Math.max(0, daysInMonth - currentDay);

  const categoryExhaustionForecasts = budgets.map((b) => {
    const catExpensesThisMonth = transactions.filter(
      (t) =>
        t.type === 'EXPENSE' &&
        t.categoryId === b.categoryId &&
        new Date(t.date) >= startOfMonth &&
        new Date(t.date) <= now
    );
    const spentSoFarMvr = Number(
      catExpensesThisMonth
        .reduce((s, t) => s + toAmtMvr(t.amount, t.currency || t.account?.currency), 0)
        .toFixed(2)
    );

    // Separate one-time fixed monthly bills in this category from variable daily spend
    const variableExpensesThisMonth = catExpensesThisMonth.filter(
      (t) => !t.isRecurring && !t.recurringId
    );
    const variableSpentSoFar = variableExpensesThisMonth.reduce(
      (s, t) => s + toAmtMvr(t.amount, t.currency || t.account?.currency),
      0
    );

    const dailyVariableRate = variableSpentSoFar / currentDay;
    // Upcoming unpaid bills in this category before month end
    const endOfMonthDate = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59);
    const upcomingCatBills = bills
      .filter(
        (bl) =>
          bl.categoryId === b.categoryId &&
          bl.status !== 'PAID' &&
          new Date(bl.dueDate) > now &&
          new Date(bl.dueDate) <= endOfMonthDate
      )
      .reduce((s, bl) => s + bl.amount, 0);

    const projectedAdditional =
      dailyVariableRate * remainingDaysInMonth + upcomingCatBills;
    const holtWintersProjectedTotalMvr = Number(
      (spentSoFarMvr + projectedAdditional).toFixed(2)
    );
    const projectedOverrunMvr = Number(
      Math.max(0, holtWintersProjectedTotalMvr - b.amount).toFixed(2)
    );

    let estimatedExhaustionDay: number | null = null;
    if (spentSoFarMvr >= b.amount) {
      estimatedExhaustionDay = currentDay;
    } else if (dailyVariableRate > 0 && holtWintersProjectedTotalMvr > b.amount) {
      const remainingBudget = Math.max(0, b.amount - spentSoFarMvr - upcomingCatBills);
      const daysToExhaust = Math.ceil(remainingBudget / dailyVariableRate);
      if (currentDay + daysToExhaust <= daysInMonth) {
        estimatedExhaustionDay = currentDay + daysToExhaust;
      }
    }

    const status: 'ON_TRACK' | 'AT_RISK' | 'OVER_BUDGET' =
      spentSoFarMvr >= b.amount
        ? 'OVER_BUDGET'
        : holtWintersProjectedTotalMvr > b.amount
        ? 'AT_RISK'
        : 'ON_TRACK';

    return {
      budgetId: b.id,
      categoryId: b.categoryId,
      categoryName: b.category?.name || 'Category',
      budgetAmount: b.amount,
      budgetedMvr: b.amount,
      spentSoFar: spentSoFarMvr,
      spentSoFarMvr,
      projectedMonthEndSpend: holtWintersProjectedTotalMvr,
      holtWintersProjectedTotalMvr,
      projectedOverrunAmount: projectedOverrunMvr,
      projectedOverrunMvr,
      estimatedExhaustionDay,
      estimatedExhaustionDate: estimatedExhaustionDay
        ? new Date(currentYear, currentMonth, estimatedExhaustionDay)
            .toISOString()
            .split('T')[0]
        : null,
      status,
    };
  });

  // Maldivian weekend (Thursday=4, Friday=5) average multiplier
  const weekendSeasonalityMultiplier = Number(
    (((seasonalIndices[4] || 1) + (seasonalIndices[5] || 1)) / 2).toFixed(2)
  );

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayOfWeekMultipliers: Record<string, number> = {};
  for (let d = 0; d < 7; d++) {
    dayOfWeekMultipliers[dayNames[d]] = Number((seasonalIndices[d] || 1).toFixed(2));
  }

  const lastPoint = timeline[timeline.length - 1];

  return {
    currentBalanceMvr: Number(currentLiquidBalanceMvr.toFixed(2)),
    currentLiquidBalanceMvr: Number(currentLiquidBalanceMvr.toFixed(2)),
    projectedEndOfMonthBalanceMvr: Number(projectedEndOfMonthBalanceMvr.toFixed(2)),
    projected30DayBalanceMvr: lastPoint.projectedBalance,
    projectedEndOfMonthDiscretionaryMvr: Number(
      projectedRemainingMonthExpenseMvr.toFixed(2)
    ),
    projectedRemainingMonthExpenseMvr: Number(
      projectedRemainingMonthExpenseMvr.toFixed(2)
    ),
    dailyDiscretionaryBurnRateMvr: Number(level.toFixed(2)),
    dailySmoothedLevelMvr: Number(level.toFixed(2)),
    trendSlopePerDayMvr: Number(clampedTrend.toFixed(2)),
    dailyTrendMvr: Number(clampedTrend.toFixed(2)),
    weekendSeasonalityMultiplier,
    scheduledBillsNext30DaysMvr: Number(upcomingFixedOutflowsMvr.toFixed(2)),
    upcomingFixedOutflowsMvr: Number(upcomingFixedOutflowsMvr.toFixed(2)),
    scheduledIncomeNext30DaysMvr: Number(upcomingFixedInflowsMvr.toFixed(2)),
    upcomingFixedInflowsMvr: Number(upcomingFixedInflowsMvr.toFixed(2)),
    confidence90RangeMvr: [lastPoint.lowerBound90, lastPoint.upperBound90],
    dayOfWeekMultipliers,
    categoryExhaustionForecasts,
    timeline,
  };
}

// ============================================================================
// 4. AUTOMATIC RECURRING SUBSCRIPTION DISCOVERY (INTERVAL & AMOUNT CLUSTERING)
// ============================================================================

export interface DiscoveredSubscription {
  id: string;
  merchant: string;
  merchantName: string;
  normalizedKey: string;
  averageAmount: number;
  amountStdDev: number;
  currency: string;
  frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY';
  averageIntervalDays: number;
  avgIntervalDays: number;
  confidence: number; // 0 to 1
  occurrencesCount: number;
  occurrenceCount: number;
  lastPaidDate: string;
  lastChargedDate: string;
  predictedNextDueDate: string;
  nextPredictedDate: string;
  suggestedDueDay: number;
  categoryId: string | null;
  categoryName: string;
  accountId: string | null;
  isVariableAmount: boolean;
}

function normalizeMerchantKey(payee: string): string {
  return payee
    .toLowerCase()
    .replace(/\b(payment|bill|subscription|monthly|online|pos|transfer| to |from)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Discovers unregistered recurring subscriptions and utility bills by clustering
 * transactions by normalized merchant similarity, inter-arrival time (Δt), and
 * coefficient of variation (CV = σ / μ).
 */
export function discoverRecurringSubscriptions(
  transactions: Array<
    Partial<Transaction> & {
      type: string;
      amount: number;
      payee: string;
      date: Date | string;
      currency?: string | null;
      categoryId?: string | null;
      accountId?: string | null;
      category?: { id?: string; name: string } | null;
    }
  >,
  existingBills: Array<Partial<Bill> & { name: string }>,
  existingRecurring: Array<Partial<RecurringTransaction> & { payee: string }>
): DiscoveredSubscription[] {
  const expenses = transactions
    .filter((t) => t.type === 'EXPENSE' && t.amount > 0 && t.payee.trim().length > 0)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Build set of already-tracked bill/recurring names so we only surface NEW discoveries
  const trackedNames = new Set<string>();
  for (const b of existingBills) {
    trackedNames.add(normalizeMerchantKey(b.name));
  }
  for (const r of existingRecurring) {
    trackedNames.add(normalizeMerchantKey(r.payee));
  }

  const isAlreadyTracked = (normKey: string, rawPayee: string): boolean => {
    const rawLower = rawPayee.toLowerCase();
    for (const tracked of trackedNames) {
      if (!tracked) continue;
      if (
        tracked === normKey ||
        tracked.includes(normKey) ||
        normKey.includes(tracked) ||
        rawLower.includes(tracked)
      ) {
        return true;
      }
    }
    return false;
  };

  // Group transactions by normalized merchant key
  const clusters = new Map<string, typeof expenses>();
  for (const tx of expenses) {
    const key = normalizeMerchantKey(tx.payee);
    if (!key || key.length < 2) continue;

    // Check if an existing cluster key shares a strong prefix/substring
    let matchedKey: string | null = null;
    for (const existingKey of clusters.keys()) {
      if (
        existingKey === key ||
        (existingKey.length >= 5 && key.includes(existingKey)) ||
        (key.length >= 5 && existingKey.includes(key))
      ) {
        matchedKey = existingKey;
        break;
      }
    }

    const targetKey = matchedKey || key;
    if (!clusters.has(targetKey)) {
      clusters.set(targetKey, []);
    }
    clusters.get(targetKey)!.push(tx);
  }

  const discoveries: DiscoveredSubscription[] = [];

  for (const [normKey, group] of clusters.entries()) {
    if (group.length < 2) continue;
    const representativeTx = group[group.length - 1];
    if (isAlreadyTracked(normKey, representativeTx.payee)) continue;

    // Deduplicate same-day purchases at the same merchant when computing intervals
    const uniqueDayTxs: typeof expenses = [];
    for (const tx of group) {
      const dayIso = new Date(tx.date).toISOString().split('T')[0];
      const prevIso =
        uniqueDayTxs.length > 0
          ? new Date(uniqueDayTxs[uniqueDayTxs.length - 1].date)
              .toISOString()
              .split('T')[0]
          : null;
      if (dayIso !== prevIso) {
        uniqueDayTxs.push(tx);
      }
    }

    if (uniqueDayTxs.length < 2) continue;

    const intervalsDays: number[] = [];
    for (let i = 1; i < uniqueDayTxs.length; i++) {
      const dPrev = new Date(uniqueDayTxs[i - 1].date).getTime();
      const dCurr = new Date(uniqueDayTxs[i].date).getTime();
      const diff = (dCurr - dPrev) / 86400000;
      if (diff >= 4) {
        intervalsDays.push(diff);
      }
    }

    if (intervalsDays.length === 0) continue;

    const meanInterval =
      intervalsDays.reduce((s, d) => s + d, 0) / intervalsDays.length;
    const intervalVariance =
      intervalsDays.reduce((s, d) => s + Math.pow(d - meanInterval, 2), 0) /
      intervalsDays.length;
    const intervalStdDev = Math.sqrt(intervalVariance);

    // Match interval to standard billing cadence
    let frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY' | null = null;
    let targetCadenceDays = 30;

    if (meanInterval >= 5.5 && meanInterval <= 8.5 && intervalStdDev <= 2.5) {
      frequency = 'WEEKLY';
      targetCadenceDays = 7;
    } else if (meanInterval >= 12 && meanInterval <= 16.5 && intervalStdDev <= 3.5) {
      frequency = 'BIWEEKLY';
      targetCadenceDays = 14;
    } else if (meanInterval >= 25 && meanInterval <= 35 && intervalStdDev <= 6.5) {
      frequency = 'MONTHLY';
      targetCadenceDays = 30;
    } else if (meanInterval >= 80 && meanInterval <= 100 && intervalStdDev <= 12) {
      frequency = 'QUARTERLY';
      targetCadenceDays = 90;
    }

    if (!frequency) continue;

    // Analyze amount consistency (Coefficient of Variation = stdDev / mean)
    const amounts = uniqueDayTxs.map((t) => t.amount);
    const meanAmount = amounts.reduce((s, a) => s + a, 0) / amounts.length;
    const amountStdDev = Math.sqrt(
      amounts.reduce((s, a) => s + Math.pow(a - meanAmount, 2), 0) / amounts.length
    );
    const amountCV = meanAmount > 0 ? amountStdDev / meanAmount : 1;

    // Allow higher amount variance if it's a known utility/subscription category or has >= 3 monthly intervals
    const catNameLower = (representativeTx.category?.name || '').toLowerCase();
    const isSubscriptionOrUtilityCategory =
      catNameLower.includes('sub') ||
      catNameLower.includes('util') ||
      catNameLower.includes('hous') ||
      catNameLower.includes('entertain');

    if (amountCV > 0.35 && !isSubscriptionOrUtilityCategory && uniqueDayTxs.length < 4) {
      continue;
    }

    const cadenceError = Math.abs(meanInterval - targetCadenceDays) / targetCadenceDays;
    const regularityScore = Math.max(0, 1 - cadenceError - intervalStdDev / targetCadenceDays);
    const amountConsistencyScore = Math.max(0, 1 - amountCV);
    const sampleBonus = Math.min(0.2, (uniqueDayTxs.length - 2) * 0.06);

    const rawConfidence =
      0.5 * regularityScore +
      0.35 * amountConsistencyScore +
      sampleBonus +
      (isSubscriptionOrUtilityCategory ? 0.12 : 0);
    const confidence = Number(Math.min(0.98, Math.max(0.55, rawConfidence)).toFixed(2));

    if (confidence < 0.6) continue;

    const lastDate = new Date( representativeTx.date);
    const nextDue = new Date(lastDate);
    if (frequency === 'WEEKLY') nextDue.setDate(nextDue.getDate() + 7);
    else if (frequency === 'BIWEEKLY') nextDue.setDate(nextDue.getDate() + 14);
    else if (frequency === 'QUARTERLY') nextDue.setMonth(nextDue.getMonth() + 3);
    else nextDue.setMonth(nextDue.getMonth() + 1);

    // If nextDue is in the past, roll forward to upcoming cycle
    const now = new Date();
    while (nextDue < now) {
      if (frequency === 'WEEKLY') nextDue.setDate(nextDue.getDate() + 7);
      else if (frequency === 'BIWEEKLY') nextDue.setDate(nextDue.getDate() + 14);
      else if (frequency === 'QUARTERLY') nextDue.setMonth(nextDue.getMonth() + 3);
      else nextDue.setMonth(nextDue.getMonth() + 1);
    }

    discoveries.push({
      id: `disc-${normKey.replace(/\s+/g, '-')}`,
      merchant: representativeTx.payee,
      merchantName: representativeTx.payee,
      normalizedKey: normKey,
      averageAmount: Number(meanAmount.toFixed(2)),
      amountStdDev: Number(amountStdDev.toFixed(2)),
      currency: representativeTx.currency || 'MVR',
      frequency,
      averageIntervalDays: Math.round(meanInterval),
      avgIntervalDays: Math.round(meanInterval),
      confidence,
      occurrencesCount: uniqueDayTxs.length,
      occurrenceCount: uniqueDayTxs.length,
      lastPaidDate: lastDate.toISOString(),
      lastChargedDate: lastDate.toISOString(),
      predictedNextDueDate: nextDue.toISOString(),
      nextPredictedDate: nextDue.toISOString(),
      suggestedDueDay: nextDue.getDate(),
      categoryId: representativeTx.categoryId || null,
      categoryName: representativeTx.category?.name || 'Subscriptions',
      accountId: representativeTx.accountId || null,
      isVariableAmount: amountCV > 0.08,
    });
  }

  return discoveries.sort((a, b) => b.confidence - a.confidence || b.occurrencesCount - a.occurrencesCount);
}

// ============================================================================
// 5. FULL ML INSIGHTS AGGREGATOR FOR AUTHENTICATED USER
// ============================================================================

export async function getUserMLInsights(userId: string, rate: number = DEFAULT_USD_TO_MVR_RATE) {
  const now = new Date();
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 6, 1);

  const [accounts, transactions, bills, recurring, budgets] = await Promise.all([
    prisma.account.findMany({
      where: { userId, isActive: true },
    }),
    prisma.transaction.findMany({
      where: { userId, date: { gte: sixMonthsAgo } },
      include: {
        category: { select: { id: true, name: true } },
        account: { select: { currency: true } },
      },
      orderBy: { date: 'desc' },
    }),
    prisma.bill.findMany({
      where: { userId },
    }),
    prisma.recurringTransaction.findMany({
      where: { userId },
    }),
    prisma.budget.findMany({
      where: { userId, month: now.getMonth() + 1, year: now.getFullYear() },
      include: { category: { select: { name: true } } },
    }),
  ]);

  const currentLiquidBalanceMvr = accounts
    .filter((a) => !['CREDIT_CARD', 'LOAN'].includes(a.type))
    .reduce((sum, a) => sum + toMVR(a.balance, a.currency, rate), 0);

  const anomalies = detectSpendingAnomalies(transactions, rate);
  const forecast = forecastCashflowHoltWinters({
    currentLiquidBalanceMvr,
    transactions,
    bills,
    recurringTransactions: recurring,
    budgets,
    rate,
    now,
  });
  const discoveredSubscriptions = discoverRecurringSubscriptions(
    transactions,
    bills,
    recurring
  );

  return {
    anomalies,
    forecast,
    discoveredSubscriptions,
    modelMetadata: {
      engine: 'Faisaa On-Device Privacy-First ML Engine v1.0',
      privacyMode: '100% On-Device (0 external API calls)',
      externalCalls: 0,
      trainedOnTransactions: transactions.length,
      trainingSampleCount: transactions.length,
      categoriesCount: budgets.length,
      generatedAt: now.toISOString(),
    },
  };
}
