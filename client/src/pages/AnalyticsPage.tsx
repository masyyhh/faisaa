import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  ComposedChart,
} from 'recharts';
import { Brain, AlertTriangle, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api, { Account, MLInsightsResponse } from '../services/api';
import {
  Card,
  Badge,
  Skeleton,
  SkeletonCard,
  SkeletonMetric,
  SkeletonChart,
  AnimatedNumber,
  SankeyDiagram,
  type SankeyNode,
} from '../components/ui';
import { formatCurrency } from '../utils/formatters';

export interface CashflowTotals {
  totalIncome?: number;
  totalExpenses?: number;
  netCashflow?: number;
  savingsRate?: number;
  [key: string]: any;
}

export interface CashflowTimelinePoint {
  date?: string;
  month?: string;
  label?: string;
  income?: number;
  expenses?: number;
  net?: number;
  savingsRate?: number;
  savingsGrowth?: number;
}

export interface SpendingCategoryItem {
  id?: string;
  name: string;
  amount: number;
  percentage?: number;
  color?: string;
}

export interface MerchantSpendingItem {
  merchant?: string;
  name?: string;
  amount: number;
  count?: number;
}

export interface BudgetPerformanceItem {
  category: string;
  budgeted: number;
  actual: number;
}

const DATE_RANGES = [
  { id: 'this_week', label: 'This Week' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'last_3_months', label: 'Last 3 Months' },
  { id: 'last_6_months', label: 'Last 6 Months' },
  { id: 'this_year', label: 'This Year' },
  { id: 'custom', label: 'Custom Range' },
];

export default function AnalyticsPage() {
  const { user, refreshTrigger } = useAuth();

  const [range, setRange] = useState('last_6_months');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [viewTab, setViewTab] = useState<'all' | 'sankey' | 'charts'>('all');

  const [cashflowData, setCashflowData] = useState<{
    timeline: CashflowTimelinePoint[];
    totals: CashflowTotals;
  }>({ timeline: [], totals: {} });
  const [categoryData, setCategoryData] = useState<{
    spendingByCategory: SpendingCategoryItem[];
    incomeByCategory?: Array<{ name: string; amount: number; color?: string; count?: number }>;
    spendingByMerchant: MerchantSpendingItem[];
  }>({
    spendingByCategory: [],
    incomeByCategory: [],
    spendingByMerchant: [],
  });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [goals, setGoals] = useState<any[]>([]);
  const [budgetPerf, setBudgetPerf] = useState<BudgetPerformanceItem[]>([]);
  const [mlInsights, setMlInsights] = useState<MLInsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        range,
        ...(range === 'custom' ? { startDate: customStart, endDate: customEnd } : {}),
      };
      const [cfRes, catRes, accRes, budRes, goalRes, mlRes] = await Promise.all([
        api.get('/analytics/cashflow', { params }),
        api.get('/analytics/categories', { params }),
        api.get('/accounts'),
        api.get('/analytics/budgets'),
        api.get('/goals').catch(() => ({ data: { success: false, goals: [] } })),
        api.get('/ml/insights').catch(() => ({ data: null })),
      ]);

      if (cfRes.data.success) setCashflowData(cfRes.data);
      if (catRes.data.success) setCategoryData(catRes.data);
      if (accRes.data.success) setAccounts(accRes.data.accounts || []);
      if (budRes.data.success) setBudgetPerf(budRes.data.performance || []);
      if (goalRes.data.success) setGoals(goalRes.data.goals || []);
      if (mlRes.data?.success) setMlInsights(mlRes.data);
    } catch (err) {
      console.error('Failed to load analytics:', err);
    } finally {
      setLoading(false);
    }
  }, [range, customStart, customEnd]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics, refreshTrigger]);

  const currency = user?.currency || 'MVR';
  const hide = user?.hideBalances;

  const { timeline = [], totals = {} } = cashflowData;
  const { spendingByCategory = [], spendingByMerchant = [] } = categoryData;

  const incomeNodes: SankeyNode[] = useMemo(() => {
    const list = categoryData.incomeByCategory || [];
    if (list.length > 0) {
      return list
        .map((i) => ({
          id: `inc-${i.name}`,
          name: i.name,
          amount: Number(i.amount) || 0,
          color: i.color || '#10B981',
          type: 'income' as const,
        }))
        .filter((n) => n.amount > 0);
    }
    const inc = Number(totals.totalIncome) || 0;
    if (inc > 0) {
      return [
        {
          id: 'inc-total',
          name: 'Total Income',
          amount: inc,
          color: '#10B981',
          type: 'income' as const,
        },
      ];
    }
    return [];
  }, [categoryData.incomeByCategory, totals.totalIncome]);

  const accountNodes: SankeyNode[] = useMemo(() => {
    if (accounts.length > 0) {
      return accounts
        .map((acc) => ({
          id: acc.id,
          name: acc.name,
          amount: Math.abs(Number(acc.balance) || 0),
          color: acc.color || '#6366F1',
          institution: acc.institution,
          type: 'account' as const,
        }))
        .filter((n) => n.amount > 0);
    }
    return [];
  }, [accounts]);

  const expenseNodes: SankeyNode[] = useMemo(() => {
    const list = spendingByCategory || [];
    if (list.length > 0) {
      return list
        .slice(0, 6)
        .map((c) => ({
          id: `cat-${c.name}`,
          name: c.name,
          amount: Number(c.amount) || 0,
          color: c.color || '#EC4899',
          type: 'expense' as const,
        }))
        .filter((n) => n.amount > 0);
    }
    const exp = Number(totals.totalExpenses) || 0;
    if (exp > 0) {
      return [
        { id: 'cat-total', name: 'Total Expenses', amount: exp, color: '#EC4899', type: 'expense' as const },
      ];
    }
    return [];
  }, [spendingByCategory, totals.totalExpenses]);

  const savingsNodes: SankeyNode[] = useMemo(() => {
    if (goals.length > 0) {
      return goals
        .slice(0, 3)
        .map((g) => ({
          id: `goal-${g.id}`,
          name: g.name,
          amount: Number(g.currentAmount) || 0,
          color: g.color || '#38BDF8',
          type: 'savings' as const,
        }))
        .filter((n) => n.amount > 0);
    }
    const net = Number(totals.netCashflow) || 0;
    if (net > 0) {
      return [
        {
          id: 'savings-ret',
          name: 'Retained Cashflow',
          amount: net,
          color: '#38BDF8',
          type: 'savings' as const,
        },
      ];
    }
    return [];
  }, [goals, totals.netCashflow]);

  if (loading && cashflowData.timeline.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-96" />
          </div>
          <Skeleton className="h-9 w-48 rounded-xl" />
        </div>
        <SkeletonMetric count={4} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SkeletonChart height="h-72" />
          <SkeletonChart height="h-72" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SkeletonCard className="h-64" />
          <SkeletonCard className="h-64" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-white/[0.06]">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white font-display tracking-tight">
            Financial Intelligence & Analytics
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Interactive visualizations across cashflow, categories, merchants, accounts, and savings growth.
          </p>
        </div>

        {/* Date Filter Pills */}
        <div className="inline-flex items-center gap-1 bg-white/[0.03] border border-white/[0.06] p-1 rounded-xl overflow-x-auto no-scrollbar max-w-full">
          {DATE_RANGES.map((r) => (
            <button
              key={r.id}
              onClick={() => setRange(r.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all shrink-0 whitespace-nowrap cursor-pointer ${
                range === r.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* View Mode Toggle Pill Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
          <button
            onClick={() => setViewTab('all')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              viewTab === 'all'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            All Visualizations
          </button>
          <button
            onClick={() => setViewTab('sankey')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              viewTab === 'sankey'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Sankey Money Flow
          </button>
          <button
            onClick={() => setViewTab('charts')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              viewTab === 'charts'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Breakdown Charts
          </button>
        </div>

        <span className="text-xs text-zinc-500">
          Base Currency: <strong className="text-zinc-300">MVR</strong>
        </span>
      </div>

      {range === 'custom' && (
        <Card className="flex flex-wrap items-center gap-3 py-3">
          <span className="text-xs text-zinc-400">Custom Date Filter:</span>
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-200 focus:outline-none"
          />
          <span className="text-xs text-zinc-500">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-200 focus:outline-none"
          />
        </Card>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Period Income</span>
          <p className="text-lg sm:text-xl font-bold text-emerald-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={totals.totalIncome ?? 0} currency={currency} hide={hide} />
          </p>
        </Card>
        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Period Expenses</span>
          <p className="text-lg sm:text-xl font-bold text-rose-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={totals.totalExpenses ?? 0} currency={currency} hide={hide} />
          </p>
        </Card>
        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Net Cashflow</span>
          <p className="text-lg sm:text-xl font-bold text-white font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={totals.netCashflow ?? 0} currency={currency} hide={hide} />
          </p>
        </Card>
        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Savings Rate</span>
          <p className="text-lg sm:text-xl font-bold text-indigo-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={totals.savingsRate ?? 0} decimals={1} suffix="%" />
          </p>
        </Card>
      </div>

      {/* On-Device Machine Learning Suite: Holt-Winters 30-Day Forecaster & Unsupervised Anomaly Detector */}
      {mlInsights && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-7 min-w-0 border-indigo-500/25">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <Brain className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-base font-bold text-white">
                    Holt-Winters 30-Day Balance Forecaster
                  </h3>
                  <Badge variant="purple">90% Confidence Band</Badge>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  On-device double exponential smoothing (α=0.28, β=0.08) + day-of-week seasonality + scheduled bills
                </p>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-zinc-400 block">Projected in 30 Days</span>
                <span className="text-sm font-bold text-emerald-400 tabular-nums">
                  {formatCurrency(mlInsights.forecast.projected30DayBalanceMvr, currency, hide)}
                </span>
              </div>
            </div>

            <div className="h-68 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={mlInsights.forecast.timeline}>
                  <defs>
                    <linearGradient id="hwBandGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366F1" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#6366F1" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                  <XAxis dataKey="dayLabel" stroke="#64748B" fontSize={10} minTickGap={16} />
                  <YAxis
                    stroke="#64748B"
                    fontSize={11}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(v: any, name: any) => [
                      formatCurrency(Number(v) || 0, currency, hide),
                      name,
                    ]}
                    contentStyle={{
                      backgroundColor: '#121523',
                      borderColor: 'rgba(255,255,255,0.1)',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="upperBound90"
                    name="90% Upper Bound"
                    stroke="none"
                    fill="url(#hwBandGrad)"
                  />
                  <Line
                    type="monotone"
                    dataKey="actualBalance"
                    name="Historical Balance"
                    stroke="#10B981"
                    strokeWidth={2.5}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="projectedBalance"
                    name="Holt-Winters Forecast"
                    stroke="#818CF8"
                    strokeWidth={2.25}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="lg:col-span-5 min-w-0 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                  <h3 className="text-base font-bold text-white">
                    Unsupervised Anomaly Inspector
                  </h3>
                </div>
                <Badge variant={mlInsights.anomalies.length > 0 ? 'warning' : 'success'}>
                  {mlInsights.anomalies.length} Detected
                </Badge>
              </div>
              <p className="text-xs text-slate-400 mb-3.5">
                Robust Modified Z-Score via Median Absolute Deviation (Z = 0.6745 × |x - median| / MAD) & 24h duplicate scan
              </p>

              {mlInsights.anomalies.length === 0 ? (
                <div className="p-5 rounded-xl bg-emerald-500/[0.05] border border-emerald-500/20 flex items-center gap-3">
                  <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-white">
                      Zero spending anomalies or duplicate charges found
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      All recent transactions fall within normal category & merchant statistical bounds.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {mlInsights.anomalies.map((anom) => (
                    <div
                      key={anom.id}
                      className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-bold text-white truncate">
                            {anom.payee}
                          </span>
                          <Badge
                            variant={
                              anom.type === 'POTENTIAL_DUPLICATE' ? 'danger' : 'warning'
                            }
                          >
                            {anom.type === 'POTENTIAL_DUPLICATE'
                              ? 'Duplicate Alert'
                              : `Z = ${anom.zScore}`}
                          </Badge>
                        </div>
                        <span className="text-xs font-bold text-rose-400 tabular-nums shrink-0">
                          {formatCurrency(anom.amount, anom.currency, hide)}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-300 leading-relaxed">
                        {anom.explanation}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-zinc-500 pt-1">
                        <span>Category: {anom.categoryName}</span>
                        <span>
                          Normal median: {formatCurrency(anom.baselineMedianMvr, 'MVR', hide)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
              <span className="flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                {mlInsights.modelMetadata.privacyMode}
              </span>
              <span>{mlInsights.modelMetadata.trainingSampleCount} records analyzed</span>
            </div>
          </Card>
        </div>
      )}

      {/* Sankey Cashflow Diagram (Money Flow) */}
      {(viewTab === 'all' || viewTab === 'sankey') && (
        <SankeyDiagram
          incomeNodes={incomeNodes}
          accountNodes={accountNodes}
          expenseNodes={expenseNodes}
          savingsNodes={savingsNodes}
          currency={currency}
          hide={hide}
        />
      )}

      {/* Visual Analytics Charts Section */}
      {(viewTab === 'all' || viewTab === 'charts') && (
        <div className="space-y-6">
          {/* Row 1: 1. Income vs Expenses + 2. Cashflow Over Time */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">1. Income vs Expenses</h3>
            <p className="text-xs text-slate-400">Direct side-by-side comparison per period</p>
          </div>
          <div className="h-68 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeline} barGap={6}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="income" name="Income" fill="#10B981" radius={[6, 6, 0, 0]} />
                <Bar dataKey="expenses" name="Expenses" fill="#F43F5E" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">2. Net Cashflow Over Time</h3>
            <p className="text-xs text-slate-400">Net surplus (Income minus Expenses) trajectory</p>
          </div>
          <div className="h-68 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeline}>
                <defs>
                  <linearGradient id="netCashGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8B5CF6" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#8B5CF6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="net"
                  name="Net Cashflow"
                  stroke="#8B5CF6"
                  strokeWidth={2.5}
                  fill="url(#netCashGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Row 2: 3. Spending by Category + 4. Spending by Merchant */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">3. Spending by Category</h3>
            <p className="text-xs text-slate-400">Proportional share of total expenses</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={spendingByCategory}
                    dataKey="amount"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={3}
                  >
                    {spendingByCategory.map((c: SpendingCategoryItem, idx: number) => (
                      <Cell key={idx} fill={c.color || '#8B5CF6'} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                    contentStyle={{
                      backgroundColor: '#121523',
                      borderColor: 'rgba(255,255,255,0.1)',
                      borderRadius: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2.5">
              {spendingByCategory.slice(0, 6).map((cat: SpendingCategoryItem) => (
                <div key={cat.name} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-slate-300">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.name}
                  </span>
                  <span className="font-bold text-white">
                    <AnimatedNumber value={cat.amount} currency={currency} hide={hide} /> ({cat.percentage}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">4. Top Spending by Merchant</h3>
            <p className="text-xs text-slate-400">Highest volume payees & vendors</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={spendingByMerchant.slice(0, 6)}
                layout="vertical"
                margin={{ left: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis type="number" stroke="#64748B" fontSize={11} />
                <YAxis
                  type="category"
                  dataKey="merchant"
                  stroke="#94A3B8"
                  fontSize={11}
                  width={120}
                />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Bar dataKey="amount" name="Merchant Spend" fill="#06B6D4" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Row 3: 5. Account Balances + 6. Monthly Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">5. Account Balances Breakdown</h3>
            <p className="text-xs text-slate-400">Current distribution across active institutions</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={accounts}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Bar dataKey="balance" name="Balance" fill="#3B82F6" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">6. Monthly Comparison Trend</h3>
            <p className="text-xs text-slate-400">Multi-series monthly income, expense & net lines</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line type="monotone" dataKey="income" name="Income" stroke="#10B981" strokeWidth={2.5} />
                <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#F43F5E" strokeWidth={2.5} />
                <Line type="monotone" dataKey="net" name="Net Surplus" stroke="#A855F7" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Row 4: 7. Budget Performance + 8. Savings Growth */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="min-w-0">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">7. Budget Performance by Category</h3>
            <p className="text-xs text-slate-400">Allocated monthly budget vs actual spend</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={budgetPerf} barGap={6}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="category" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="budgeted" name="Budgeted" fill="#6366F1" radius={[6, 6, 0, 0]} />
                <Bar dataKey="actual" name="Actual Spent" fill="#F59E0B" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="min-w-0">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-white">8. Cumulative Savings Growth</h3>
              <p className="text-xs text-slate-400">Compounding liquid & reserve accumulation</p>
            </div>
            <Badge variant={(totals.savingsRate ?? 0) >= 0 ? 'success' : 'danger'}>
              {(totals.savingsRate ?? 0) >= 0 ? '+' : ''}
              {Number(totals.savingsRate ?? 0).toFixed(1)}% Savings Rate
            </Badge>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeline}>
                <defs>
                  <linearGradient id="savingsGrowthGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  formatter={(v: any) => formatCurrency(Number(v) || 0, currency, hide)}
                  contentStyle={{
                    backgroundColor: '#121523',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="savingsGrowth"
                  name="Cumulative Savings"
                  stroke="#10B981"
                  strokeWidth={2.5}
                  fill="url(#savingsGrowthGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  )}
</div>
);
}
