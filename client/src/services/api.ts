import axios, { type InternalAxiosRequestConfig } from 'axios';
import { saveOfflineCache, getOfflineCache } from '../utils/offlineCache';

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  username: string | null;
  email: string;
  currency: string;
  secondaryCurrency: string;
  usdToMvrRate: number;
  dateFormat: string;
  theme: string;
  avatarUrl: string | null;
  notifyBudgetAlerts: boolean;
  notifyBillReminders: boolean;
  notifyGoalMilestones: boolean;
  telegramEnabled: boolean;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  hasPendingTelegramLink?: boolean;
  hideBalances: boolean;
  createdAt: string | Date;
}

export interface AuthResponse {
  success: boolean;
  token?: string;
  user?: User;
  message?: string;
}

export interface Account {
  id: string;
  userId: string;
  name: string;
  type: string;
  balance: number;
  initialBalance: number;
  currency: string;
  color: string;
  icon: string;
  institution?: string | null;
  lastFour?: string | null;
  notes?: string | null;
  isDefault?: boolean;
  isActive: boolean;
  balanceInMvr?: number;
  balanceInUsd?: number;
  monthlyIncome?: number;
  monthlyExpenses?: number;
  transactionCount?: number;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface Category {
  id: string;
  userId: string;
  name: string;
  type: string;
  icon: string;
  color: string;
  isDefault: boolean;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface Transaction {
  id: string;
  userId: string;
  accountId: string;
  transferToAccountId?: string | null;
  categoryId?: string | null;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  amount: number;
  currency: string;
  exchangeRateUsed: number;
  payee: string;
  description?: string | null;
  notes?: string | null;
  date: string | Date;
  isRecurring: boolean;
  recurringId?: string | null;
  account?: Account;
  transferToAccount?: Account | null;
  category?: Category | null;
  tags?: string[];
  tagObjects?: Tag[];
  amountInMvr?: number;
  amountInUsd?: number;
}

export interface Budget {
  id: string;
  userId: string;
  name?: string;
  categoryId: string;
  category: Category;
  amount: number;
  month: number;
  year: number;
  alertThreshold: number;
  color?: string;
  spent?: number;
  remaining?: number;
  percentage?: number;
}

export interface Milestone {
  label: string;
  amount: number;
  reached?: boolean;
}

export interface SavingsGoal {
  id: string;
  userId: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string | Date | null;
  color: string;
  icon: string;
  description?: string | null;
  milestones?: Milestone[];
  percentage?: number;
  remainingAmount?: number;
  daysRemaining?: number | null;
  monthlyNeeded?: number | null;
}

export interface Bill {
  id: string;
  userId: string;
  accountId?: string | null;
  categoryId?: string | null;
  name: string;
  amount: number;
  frequency: string;
  dueDate: string | Date;
  dueDay?: number | null;
  status: 'UPCOMING' | 'PAID' | 'OVERDUE' | 'CANCELLED';
  isSubscription: boolean;
  autoPay: boolean;
  website?: string | null;
  notes?: string | null;
  lastPaidDate?: string | Date | null;
  account?: Account | null;
  category?: Category | null;
}

export interface RecurringTransaction {
  id: string;
  userId: string;
  accountId: string;
  categoryId?: string | null;
  type: 'INCOME' | 'EXPENSE';
  amount: number;
  currency: string;
  payee: string;
  description?: string | null;
  frequency: string;
  interval?: number;
  startDate: string | Date;
  endDate?: string | Date | null;
  nextOccurrence: string | Date;
  isActive: boolean;
  account?: Account;
  category?: Category | null;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER';
  isRead: boolean;
  actionUrl?: string | null;
  createdAt: string | Date;
}

export interface CurrencyExchange {
  id: string;
  userId: string;
  fromAccountId?: string | null;
  toAccountId?: string | null;
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  toAmount: number;
  exchangeRate: number;
  notes?: string | null;
  date: string | Date;
  fromAccount?: Account | null;
  toAccount?: Account | null;
}

export interface ExchangeRateHistory {
  id: string;
  rate: number;
  note?: string | null;
  date: string;
  createdAt: string | Date;
}

export interface LoanPayment {
  id: string;
  loanId: string;
  userId: string;
  amount: number;
  principalAmount: number;
  interestAmount: number;
  date: string;
  accountId?: string | null;
  transactionId?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface Loan {
  id: string;
  userId: string;
  name: string;
  type: 'OWED_BY_ME' | 'OWED_TO_ME';
  category: string;
  lender?: string | null;
  originalAmount: number;
  remainingBalance: number;
  interestRate: number;
  minimumPayment: number;
  currency: string;
  startDate: string;
  dueDate?: string | null;
  dueDay?: number | null;
  accountId?: string | null;
  color: string;
  notes?: string | null;
  status: 'ACTIVE' | 'PAID_OFF' | 'ARCHIVED';
  paidAmount?: number;
  progressPercentage?: number;
  estimatedMonths?: number | null;
  projectedPayoffDate?: string | null;
  monthlyInterestAmount?: number;
  account?: Account | null;
  payments?: LoanPayment[];
}

export interface LoanSummary {
  totalOwedByMe: number;
  totalOwedToMe: number;
  netDebtBalance: number;
  totalMonthlyCommitment: number;
  activeDebtsCount: number;
  activeReceivablesCount: number;
  paidOffCount: number;
}

export interface LoansResponse {
  success: boolean;
  loans: Loan[];
  snowballRanked: Array<{ id: string; name: string; rank: number; remainingBalance: number }>;
  avalancheRanked: Array<{ id: string; name: string; rank: number; interestRate: number }>;
  summary: LoanSummary;
}

export interface ShoppingListItem {
  id: string;
  listId: string;
  userId: string;
  name: string;
  quantity: number;
  unit?: string | null;
  estimatedPrice: number;
  actualPrice?: number | null;
  isChecked: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingList {
  id: string;
  userId: string;
  name: string;
  store?: string | null;
  currency: 'MVR' | 'USD';
  accountId?: string | null;
  categoryId?: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';
  transactionId?: string | null;
  color: string;
  icon: string;
  notes?: string | null;
  items: ShoppingListItem[];
  account?: Account | null;
  category?: Category | null;
  estimatedTotal: number;
  checkedTotal: number;
  uncheckedTotal: number;
  estimatedTotalMvr: number;
  checkedTotalMvr: number;
  checkedCount: number;
  totalCount: number;
  progressPercentage: number;
  categoryBudget?: {
    budgeted: number;
    spent: number;
    remaining: number;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingListsSummary {
  activeListsCount: number;
  completedListsCount: number;
  totalPlannedMvr: number;
  totalInCartMvr: number;
  totalActiveItems: number;
  totalCheckedItems: number;
}

export interface CategoryPrediction {
  categoryId: string;
  categoryName: string;
  confidence: number;
  source: 'naive_bayes_user_history' | 'naive_bayes_prior';
  topCandidates: Array<{
    categoryId: string;
    categoryName: string;
    probability: number;
  }>;
}

export interface LocalShopProduct {
  id: string;
  name: string;
  nameDhivehi?: string | null;
  brand?: string | null;
  price: number;
  currency: 'MVR' | 'USD';
  unit?: string | null;
  storeName: string;
  source: 'agumagu_trade_gov' | 'aguheyo';
  sourceLabel: string;
  url?: string | null;
  imageUrl?: string | null;
  inStock: boolean;
  categoryName?: string | null;
}

export interface ShoppingItemPrediction {
  predictedPrice: number | null;
  currency: 'MVR' | 'USD';
  predictedUnit: string | null;
  predictedStore: string | null;
  categoryPrediction: CategoryPrediction | null;
  sampleSize: number;
  confidence: number;
}

export interface SpendingAnomaly {
  id: string;
  transactionId: string;
  type: 'STATISTICAL_OUTLIER' | 'POTENTIAL_DUPLICATE';
  severity: 'HIGH' | 'MEDIUM';
  payee: string;
  amount: number;
  currency: string;
  amountMvr: number;
  date: string;
  categoryName: string;
  zScore: number;
  baselineMedianMvr: number;
  multipleOfNormal: number;
  explanation: string;
}

export interface DailyForecastPoint {
  date: string;
  dayLabel: string;
  isHistorical: boolean;
  actualExpense?: number;
  actualBalance?: number;
  predictedDiscretionaryExpense: number;
  scheduledBillsExpense: number;
  scheduledRecurringIncome: number;
  projectedBalance: number;
  lowerBound90: number;
  upperBound90: number;
}

export interface HoltWintersForecastResult {
  currentBalanceMvr: number;
  projectedEndOfMonthBalanceMvr: number;
  projected30DayBalanceMvr: number;
  projectedEndOfMonthDiscretionaryMvr: number;
  scheduledBillsNext30DaysMvr: number;
  scheduledIncomeNext30DaysMvr: number;
  dailyDiscretionaryBurnRateMvr: number;
  trendSlopePerDayMvr: number;
  confidence90RangeMvr: [number, number];
  dayOfWeekMultipliers: Record<string, number>;
  timeline: DailyForecastPoint[];
  categoryExhaustionForecasts: Array<{
    categoryId: string;
    categoryName: string;
    budgetAmount: number;
    spentSoFar: number;
    projectedMonthEndSpend: number;
    projectedOverrunAmount: number;
    estimatedExhaustionDate: string | null;
    status: 'SAFE' | 'AT_RISK' | 'PROJECTED_OVERRUN';
  }>;
}

export interface DiscoveredSubscription {
  merchantName: string;
  normalizedKey: string;
  frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY';
  averageAmount: number;
  currency: string;
  amountStdDev: number;
  occurrenceCount: number;
  avgIntervalDays: number;
  lastChargedDate: string;
  nextPredictedDate: string;
  categoryId: string | null;
  categoryName: string;
  accountId: string | null;
  confidence: number;
  isVariableAmount: boolean;
}

export interface MLInsightsResponse {
  success: boolean;
  anomalies: SpendingAnomaly[];
  forecast: HoltWintersForecastResult;
  discoveredSubscriptions: DiscoveredSubscription[];
  modelMetadata: {
    privacyMode: string;
    trainingSampleCount: number;
    categoriesCount: number;
    generatedAt: string;
  };
}

export interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  [key: string]: any;
}

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true, // Enables browser to automatically transmit secure httpOnly cookies
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'FaisaaApp',
  },
});

// Clear legacy insecure tokens from localStorage
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('faisaa_token');
    localStorage.removeItem('finora_token');
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

// In-memory access token storage (OWASP compliant: not accessible via localStorage XSS)
let inMemoryToken: string | null = null;

export const setAuthToken = (token: string | null) => {
  inMemoryToken = token;
};

export const getAuthToken = () => inMemoryToken;

// Attach Authorization header if in-memory token exists (HTTP-only cookies sent via withCredentials)
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (inMemoryToken && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return config;
});

interface FailedQueueItem {
  resolve: (token: string | null) => void;
  reject: (error: any) => void;
}

let isRefreshing = false;
let failedQueue: FailedQueueItem[] = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

// Response Interceptor: Dual-Token Silent Refresh on 401 & Persistent Offline Cache
api.interceptors.response.use(
  (response) => {
    if (response.config.method?.toLowerCase() === 'get' && response.status === 200) {
      saveOfflineCache(response.config.url, response.data);
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    // Return cached read snapshot if network dropped
    const isNetworkError =
      !error.response ||
      error.code === 'ERR_NETWORK' ||
      error.code === 'ECONNABORTED' ||
      (typeof navigator !== 'undefined' && !navigator.onLine);

    if (isNetworkError && originalRequest?.method?.toLowerCase() === 'get') {
      const cached = getOfflineCache(originalRequest.url);
      if (cached) {
        return Promise.resolve({
          data: cached,
          status: 200,
          statusText: 'OK (Offline Cache)',
          headers: {},
          config: originalRequest,
        });
      }
    }

    // Do not attempt refresh on auth endpoints to prevent loops
    const isAuthEndpoint =
      originalRequest?.url?.includes('/auth/login') ||
      originalRequest?.url?.includes('/auth/register') ||
      originalRequest?.url?.includes('/auth/refresh');

    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      if (isRefreshing) {
        return new Promise<string | null>((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            if (token) {
              originalRequest.headers.Authorization = `Bearer ${token}`;
            }
            return api(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const { data } = await api.post('/auth/refresh');
        const newToken = data.token || null;
        setAuthToken(newToken);
        processQueue(null, newToken);
        return api(originalRequest);
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        setAuthToken(null);
        const path = window.location.pathname;
        if (path !== '/login' && path !== '/register') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export default api;
