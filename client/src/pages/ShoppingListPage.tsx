import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ShoppingCart,
  Plus,
  Check,
  Trash2,
  Edit3,
  RotateCcw,
  CheckCircle2,
  Store,
  AlertTriangle,
  Receipt,
  Sparkles,
  ExternalLink,
  Globe,
  Building2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api, {
  type ShoppingList,
  type ShoppingListItem,
  type ShoppingListsSummary,
  type ShoppingItemPrediction,
  type LocalShopProduct,
  type Account,
  type Category,
} from '../services/api';
import {
  Card,
  Button,
  Badge,
  ProgressBar,
  Modal,
  ConfirmDialog,
  EmptyState,
  Skeleton,
  SkeletonCard,
  SkeletonMetric,
  AnimatedNumber,
  AmbientHalo,
} from '../components/ui';
import { formatCurrency } from '../utils/formatters';
import { triggerConfetti } from '../utils/confetti';

/**
 * Parse natural quick-add strings like:
 * - "2x Milk 45" -> { name: "Milk", quantity: 2, estimatedPrice: 45 }
 * - "Basmati Rice 120" -> { name: "Basmati Rice", quantity: 1, estimatedPrice: 120 }
 * - "Coffee Beans" -> { name: "Coffee Beans", quantity: 1, estimatedPrice: 0 }
 */
function parseQuickAddInput(input: string): {
  name: string;
  quantity: number;
  estimatedPrice: number;
} {
  let clean = input.trim();
  let quantity = 1;

  // Match leading "2x " or "2 * "
  const leadQty = clean.match(/^(\d+(?:\.\d+)?)\s*[xX*]\s+(.+)$/);
  if (leadQty) {
    quantity = Math.max(0.01, parseFloat(leadQty[1]) || 1);
    clean = leadQty[2].trim();
  }

  // Match trailing price e.g. "Almond Milk 65.50" or "Almond Milk $12"
  let estimatedPrice = 0;
  const priceMatch = clean.match(/^(.+?)\s+\$?(\d+(?:\.\d{1,2})?)$/);
  if (priceMatch && priceMatch[1].trim().length > 0) {
    clean = priceMatch[1].trim();
    estimatedPrice = Math.max(0, parseFloat(priceMatch[2]) || 0);
  }

  return {
    name: clean,
    quantity,
    estimatedPrice,
  };
}

export default function ShoppingListPage() {
  const { user, addToast, refreshTrigger, triggerDataRefresh } = useAuth();

  const [lists, setLists] = useState<ShoppingList[]>([]);
  const [summary, setSummary] = useState<ShoppingListsSummary>({
    activeListsCount: 0,
    completedListsCount: 0,
    totalPlannedMvr: 0,
    totalInCartMvr: 0,
    totalActiveItems: 0,
    totalCheckedItems: 0,
  });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [statusTab, setStatusTab] = useState<'ACTIVE' | 'COMPLETED'>('ACTIVE');
  const [loading, setLoading] = useState(true);

  // Quick-add bar state
  const [quickItemInput, setQuickItemInput] = useState('');
  const [quickQty, setQuickQty] = useState('1');
  const [quickPrice, setQuickPrice] = useState('');
  const [addingItem, setAddingItem] = useState(false);
  const [mlItemPrediction, setMlItemPrediction] = useState<ShoppingItemPrediction | null>(null);
  const [localShopProducts, setLocalShopProducts] = useState<LocalShopProduct[]>([]);
  const [loadingLocalProducts, setLoadingLocalProducts] = useState(false);

  // Create / Edit List Modal
  const [listModalOpen, setListModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<ShoppingList | null>(null);
  const [savingList, setSavingList] = useState(false);
  const [listForm, setListForm] = useState({
    name: '',
    store: '',
    currency: 'MVR' as 'MVR' | 'USD',
    accountId: '',
    categoryId: '',
    notes: '',
  });

  // Checkout Modal
  const [checkoutModalList, setCheckoutModalList] = useState<ShoppingList | null>(null);
  const [checkoutAccountId, setCheckoutAccountId] = useState('');
  const [checkoutCategoryId, setCheckoutCategoryId] = useState('');
  const [resetAfterCheckout, setResetAfterCheckout] = useState(false);
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  // Delete List Dialog
  const [deleteTargetList, setDeleteTargetList] = useState<ShoppingList | null>(null);
  const [deletingList, setDeletingList] = useState(false);

  const hide = user?.hideBalances;

  const loadShoppingData = useCallback(async () => {
    try {
      const [sRes, aRes, cRes] = await Promise.all([
        api.get('/shopping-lists'),
        api.get('/accounts'),
        api.get('/categories'),
      ]);

      if (sRes.data.success) {
        const fetchedLists: ShoppingList[] = sRes.data.shoppingLists || [];
        setLists(fetchedLists);
        if (sRes.data.summary) setSummary(sRes.data.summary);

        setSelectedListId((prevId) => {
          if (prevId && fetchedLists.some((l) => l.id === prevId)) return prevId;
          const firstActive = fetchedLists.find((l) => l.status === 'ACTIVE');
          return firstActive?.id || fetchedLists[0]?.id || null;
        });
      }
      if (aRes.data.success) {
        setAccounts(aRes.data.accounts || []);
      }
      if (cRes.data.success) {
        setCategories(
          (cRes.data.categories || []).filter((c: Category) => c.type === 'EXPENSE')
        );
      }
    } catch {
      addToast('Failed to load shopping lists.', 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadShoppingData();
  }, [loadShoppingData, refreshTrigger]);

  useEffect(() => {
    const parsed = parseQuickAddInput(quickItemInput);
    if (!parsed.name || parsed.name.length < 2) {
      setMlItemPrediction(null);
      setLocalShopProducts([]);
      return;
    }

    setLoadingLocalProducts(true);
    const timer = setTimeout(async () => {
      try {
        const [mlRes, shopRes] = await Promise.all([
          api
            .post('/ml/predict-shopping-item', { name: parsed.name })
            .catch(() => ({ data: null })),
          api
            .get('/shopping-lists/products/search', { params: { q: parsed.name } })
            .catch(() => ({ data: { products: [] } })),
        ]);
        setMlItemPrediction(mlRes.data?.prediction || null);
        setLocalShopProducts(shopRes.data?.products || []);
      } catch {
        setMlItemPrediction(null);
        setLocalShopProducts([]);
      } finally {
        setLoadingLocalProducts(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [quickItemInput]);

  const handleSelectLocalProduct = (prod: LocalShopProduct) => {
    setQuickItemInput(prod.name);
    setQuickPrice(String(prod.price));
    setLocalShopProducts([]);
  };

  const filteredLists = useMemo(() => {
    return lists.filter((l) =>
      statusTab === 'ACTIVE' ? l.status === 'ACTIVE' : l.status === 'COMPLETED'
    );
  }, [lists, statusTab]);

  const selectedList = useMemo(() => {
    return (
      filteredLists.find((l) => l.id === selectedListId) ||
      filteredLists[0] ||
      null
    );
  }, [filteredLists, selectedListId]);

  const openCreateListModal = () => {
    setEditingList(null);
    const defaultAcc =
      accounts.find((a) => a.isDefault && a.isActive) || accounts[0];
    const defaultCat =
      categories.find(
        (c) =>
          c.name.toLowerCase().includes('grocer') ||
          c.name.toLowerCase().includes('shop')
      ) || categories[0];

    setListForm({
      name: '',
      store: '',
      currency: (defaultAcc?.currency === 'USD' ? 'USD' : 'MVR') as 'MVR' | 'USD',
      accountId: defaultAcc?.id || '',
      categoryId: defaultCat?.id || '',
      notes: '',
    });
    setListModalOpen(true);
  };

  const openEditListModal = (list: ShoppingList) => {
    setEditingList(list);
    setListForm({
      name: list.name,
      store: list.store || '',
      currency: list.currency || 'MVR',
      accountId: list.accountId || '',
      categoryId: list.categoryId || '',
      notes: list.notes || '',
    });
    setListModalOpen(true);
  };

  const handleSaveList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!listForm.name.trim()) return;
    setSavingList(true);
    try {
      const payload = {
        name: listForm.name.trim(),
        store: listForm.store.trim() || null,
        currency: listForm.currency,
        accountId: listForm.accountId || null,
        categoryId: listForm.categoryId || null,
        notes: listForm.notes.trim() || null,
      };

      if (editingList) {
        await api.put(`/shopping-lists/${editingList.id}`, payload);
        addToast('Shopping list updated!', 'success');
      } else {
        const res = await api.post('/shopping-lists', payload);
        if (res.data?.shoppingList?.id) {
          setStatusTab('ACTIVE');
          setSelectedListId(res.data.shoppingList.id);
        }
        addToast('Shopping list created!', 'success');
      }
      setListModalOpen(false);
      await loadShoppingData();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to save shopping list.', 'error');
    } finally {
      setSavingList(false);
    }
  };

  const handleDeleteList = async () => {
    if (!deleteTargetList) return;
    setDeletingList(true);
    try {
      await api.delete(`/shopping-lists/${deleteTargetList.id}`);
      addToast('Shopping list deleted.', 'info');
      setDeleteTargetList(null);
      await loadShoppingData();
    } catch {
      addToast('Failed to delete shopping list.', 'error');
    } finally {
      setDeletingList(false);
    }
  };

  const handleQuickAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedList || !quickItemInput.trim()) return;
    setAddingItem(true);
    try {
      const parsed = parseQuickAddInput(quickItemInput);
      const explicitQty = parseFloat(quickQty);
      const explicitPrice = parseFloat(quickPrice);

      const quantity =
        !isNaN(explicitQty) && explicitQty > 0 && explicitQty !== 1
          ? explicitQty
          : parsed.quantity;
      const estimatedPrice =
        !isNaN(explicitPrice) && explicitPrice >= 0 && quickPrice.trim() !== ''
          ? explicitPrice
          : parsed.estimatedPrice > 0
          ? parsed.estimatedPrice
          : mlItemPrediction?.predictedPrice || 0;

      await api.post(`/shopping-lists/${selectedList.id}/items`, {
        name: parsed.name,
        quantity,
        estimatedPrice,
      });

      setQuickItemInput('');
      setQuickQty('1');
      setQuickPrice('');
      setMlItemPrediction(null);
      await loadShoppingData();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to add item.', 'error');
    } finally {
      setAddingItem(false);
    }
  };

  const handleToggleItemCheck = async (list: ShoppingList, item: ShoppingListItem) => {
    try {
      await api.patch(`/shopping-lists/${list.id}/items/${item.id}`, {
        isChecked: !item.isChecked,
      });
      await loadShoppingData();
    } catch {
      addToast('Failed to update item.', 'error');
    }
  };

  const handleUpdateItemPriceOrQty = async (
    listId: string,
    itemId: string,
    updates: { estimatedPrice?: number; actualPrice?: number | null; quantity?: number }
  ) => {
    try {
      await api.patch(`/shopping-lists/${listId}/items/${itemId}`, updates);
      await loadShoppingData();
    } catch {
      addToast('Could not update item details.', 'error');
    }
  };

  const handleDeleteItem = async (listId: string, itemId: string) => {
    try {
      await api.delete(`/shopping-lists/${listId}/items/${itemId}`);
      await loadShoppingData();
    } catch {
      addToast('Failed to remove item.', 'error');
    }
  };

  const handleResetList = async (list: ShoppingList) => {
    try {
      await api.post(`/shopping-lists/${list.id}/reset`);
      addToast(`"${list.name}" reset and ready to shop again!`, 'success');
      setStatusTab('ACTIVE');
      setSelectedListId(list.id);
      await loadShoppingData();
    } catch {
      addToast('Failed to reset shopping list.', 'error');
    }
  };

  const openCheckoutModal = (list: ShoppingList) => {
    const defaultAcc =
      accounts.find((a) => a.id === list.accountId) ||
      accounts.find((a) => a.isDefault && a.isActive) ||
      accounts[0];
    setCheckoutModalList(list);
    setCheckoutAccountId(defaultAcc?.id || '');
    setCheckoutCategoryId(list.categoryId || categories[0]?.id || '');
    setResetAfterCheckout(false);
    setCheckoutNotes('');
  };

  const handleConfirmCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutModalList) return;
    setCheckingOut(true);
    try {
      const res = await api.post(`/shopping-lists/${checkoutModalList.id}/checkout`, {
        accountId: checkoutAccountId || undefined,
        categoryId: checkoutCategoryId || undefined,
        resetAfterCheckout,
        notes: checkoutNotes.trim() || undefined,
      });
      triggerConfetti();
      addToast(res.data?.message || 'Shopping trip logged to transactions!', 'success');
      setCheckoutModalList(null);
      await loadShoppingData();
      triggerDataRefresh();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Checkout failed.', 'error');
    } finally {
      setCheckingOut(false);
    }
  };

  if (loading && lists.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-96" />
          </div>
          <Skeleton className="h-9 w-36 rounded-xl" />
        </div>
        <SkeletonMetric count={4} />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-3">
            <SkeletonCard className="h-28" />
            <SkeletonCard className="h-28" />
          </div>
          <div className="lg:col-span-8">
            <SkeletonCard className="h-96" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-white/[0.06]">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white font-display tracking-tight flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-emerald-400" />
            Smart Shopping Lists
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Plan grocery & shopping trips, track live in-cart totals against your monthly budget, and log expenses in 1 click.
          </p>
        </div>

        <Button size="sm" onClick={openCreateListModal}>
          <Plus className="w-3.5 h-3.5" /> New Shopping List
        </Button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Planned Cart Total</span>
          <p className="text-lg sm:text-xl font-bold text-white font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={summary.totalPlannedMvr} currency="MVR" hide={hide} />
          </p>
          <span className="text-[11px] text-zinc-500 mt-0.5 block">
            Across {summary.activeListsCount} active list{summary.activeListsCount === 1 ? '' : 's'}
          </span>
        </Card>

        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Checked in Cart</span>
          <p className="text-lg sm:text-xl font-bold text-emerald-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={summary.totalInCartMvr} currency="MVR" hide={hide} />
          </p>
          <span className="text-[11px] text-zinc-500 mt-0.5 block">
            {summary.totalCheckedItems} of {summary.totalActiveItems} items picked
          </span>
        </Card>

        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Remaining to Pick</span>
          <p className="text-lg sm:text-xl font-bold text-indigo-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber
              value={Math.max(0, summary.totalPlannedMvr - summary.totalInCartMvr)}
              currency="MVR"
              hide={hide}
            />
          </p>
          <span className="text-[11px] text-zinc-500 mt-0.5 block">
            {Math.max(0, summary.totalActiveItems - summary.totalCheckedItems)} items remaining
          </span>
        </Card>

        <Card className="p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-zinc-400">Completed Trips</span>
          <p className="text-lg sm:text-xl font-bold text-amber-400 font-display tabular-nums mt-1 truncate">
            <AnimatedNumber value={summary.completedListsCount} decimals={0} /> Trips
          </p>
          <span className="text-[11px] text-zinc-500 mt-0.5 block">
            Logged to transaction ledger
          </span>
        </Card>
      </div>

      {/* Status Filter Tabs */}
      <div className="inline-flex p-1 rounded-xl bg-white/[0.03] border border-white/[0.06] gap-1">
        <button
          type="button"
          onClick={() => {
            setStatusTab('ACTIVE');
            const first = lists.find((l) => l.status === 'ACTIVE');
            if (first) setSelectedListId(first.id);
          }}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            statusTab === 'ACTIVE'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          Active Lists ({lists.filter((l) => l.status === 'ACTIVE').length})
        </button>
        <button
          type="button"
          onClick={() => {
            setStatusTab('COMPLETED');
            const first = lists.find((l) => l.status === 'COMPLETED');
            if (first) setSelectedListId(first.id);
          }}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            statusTab === 'COMPLETED'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          Completed ({lists.filter((l) => l.status === 'COMPLETED').length})
        </button>
      </div>

      {filteredLists.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title={
            statusTab === 'ACTIVE'
              ? 'No active shopping lists yet'
              : 'No completed shopping lists yet'
          }
          description={
            statusTab === 'ACTIVE'
              ? 'Create a shopping list with estimated item prices to track your cart total against your monthly budget and log the final expense in one click.'
              : 'Once you check out an active shopping list, it will appear here so you can review or reuse it anytime.'
          }
          action={
            statusTab === 'ACTIVE' ? (
              <Button size="sm" onClick={openCreateListModal}>
                <Plus className="w-4 h-4" /> Create Shopping List
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Shopping Lists Selector */}
          <div className="lg:col-span-4 space-y-3">
            {filteredLists.map((list) => {
              const isSelected = selectedList?.id === list.id;
              return (
                <div
                  key={list.id}
                  onClick={() => setSelectedListId(list.id)}
                  className={`faisaa-card rounded-2xl p-4 border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#141622] border-indigo-500/60 shadow-lg shadow-indigo-500/10'
                      : 'bg-[#111218] border-white/[0.06] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-white truncate">
                          {list.name}
                        </h3>
                        <Badge variant={list.currency === 'USD' ? 'success' : 'purple'}>
                          {list.currency}
                        </Badge>
                      </div>
                      <p className="text-xs text-zinc-400 truncate mt-0.5 flex items-center gap-1.5">
                        {list.store && (
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <Store className="w-3 h-3 text-emerald-400" />
                            {list.store} •
                          </span>
                        )}
                        <span>{list.category?.name || 'Uncategorized'}</span>
                      </p>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditListModal(list)}
                        title="Edit list"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetList(list)}
                        title="Delete list"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3.5 space-y-1.5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-zinc-400">
                        {list.checkedCount} / {list.totalCount} items checked
                      </span>
                      <span className="font-bold text-white tabular-nums">
                        {formatCurrency(list.estimatedTotal, list.currency, hide)}
                      </span>
                    </div>
                    <ProgressBar
                      value={list.progressPercentage}
                      color={list.status === 'COMPLETED' ? '#10B981' : '#6366F1'}
                      height="h-1.5"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Column: Active Shopping List Detail & In-Store Checklist */}
          {selectedList && (
            <div className="lg:col-span-8 space-y-4">
              {/* List Header + Budget Impact Banner */}
              <Card className="p-0 overflow-hidden">
                <AmbientHalo
                  status={
                    selectedList.categoryBudget &&
                    selectedList.estimatedTotalMvr > selectedList.categoryBudget.remaining
                      ? 'negative'
                      : 'positive'
                  }
                  intensity="subtle"
                  position="top-right"
                  className="p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-white font-display">
                          {selectedList.name}
                        </h2>
                        {selectedList.store && (
                          <Badge variant="default">
                            <Store className="w-3 h-3 mr-1 text-emerald-400" />
                            {selectedList.store}
                          </Badge>
                        )}
                        {selectedList.category && (
                          <Badge variant="purple">{selectedList.category.name}</Badge>
                        )}
                      </div>
                      {selectedList.notes && (
                        <p className="text-xs text-zinc-400 mt-1">{selectedList.notes}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedList.status === 'COMPLETED' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleResetList(selectedList)}
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Reuse / Shop Again
                        </Button>
                      ) : (
                        <>
                          {selectedList.checkedCount > 0 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleResetList(selectedList)}
                              title="Uncheck all items"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Reset Checks
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={selectedList.items.length === 0}
                            onClick={() => openCheckoutModal(selectedList)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Complete & Log Expense
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Cart Valuation & Linked Category Budget Impact */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                    <div>
                      <span className="text-[11px] text-zinc-400 block">Estimated List Total</span>
                      <span className="text-base font-bold text-white tabular-nums">
                        {formatCurrency(
                          selectedList.estimatedTotal,
                          selectedList.currency,
                          hide
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-zinc-400 block">
                        In Cart ({selectedList.checkedCount} checked)
                      </span>
                      <span className="text-base font-bold text-emerald-400 tabular-nums">
                        {formatCurrency(
                          selectedList.checkedTotal,
                          selectedList.currency,
                          hide
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-zinc-400 block">
                        {selectedList.category?.name
                          ? `${selectedList.category.name} Budget Left`
                          : 'Payment Account'}
                      </span>
                      {selectedList.categoryBudget ? (
                        <span
                          className={`text-base font-bold tabular-nums ${
                            selectedList.estimatedTotalMvr >
                            selectedList.categoryBudget.remaining
                              ? 'text-rose-400'
                              : 'text-indigo-400'
                          }`}
                        >
                          {formatCurrency(
                            selectedList.categoryBudget.remaining,
                            'MVR',
                            hide
                          )}
                        </span>
                      ) : (
                        <span className="text-sm font-semibold text-zinc-200 truncate block mt-0.5">
                          {selectedList.account?.name || 'Default Account'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Budget Warning if estimated cart exceeds remaining category budget */}
                  {selectedList.categoryBudget &&
                    selectedList.estimatedTotalMvr >
                      selectedList.categoryBudget.remaining && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-2 text-xs text-amber-300">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          This list ({formatCurrency(selectedList.estimatedTotalMvr, 'MVR', hide)}) exceeds your remaining{' '}
                          <strong>{selectedList.category?.name}</strong> budget by{' '}
                          <strong>
                            {formatCurrency(
                              selectedList.estimatedTotalMvr -
                                selectedList.categoryBudget.remaining,
                              'MVR',
                              hide
                            )}
                          </strong>
                          .
                        </span>
                      </div>
                    )}
                </AmbientHalo>
              </Card>

              {/* Quick-Add Item Bar */}
              {selectedList.status === 'ACTIVE' && (
                <Card className="p-3.5">
                  <form
                    onSubmit={handleQuickAddItem}
                    className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
                  >
                    <div className="flex-1 relative">
                      <input
                        type="text"
                        value={quickItemInput}
                        onChange={(e) => setQuickItemInput(e.target.value)}
                        placeholder='Quick add item (e.g. "2x Milk 45" or "Basmati Rice")...'
                        className="w-full px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.08] text-xs sm:text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={quickQty}
                        onChange={(e) => setQuickQty(e.target.value)}
                        placeholder="Qty"
                        title="Quantity"
                        className="w-16 px-2.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.08] text-xs text-white text-center tabular-nums focus:outline-none focus:border-indigo-500"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={quickPrice}
                        onChange={(e) => setQuickPrice(e.target.value)}
                        placeholder={`Price (${selectedList.currency})`}
                        title="Estimated Unit Price"
                        className="w-28 px-2.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.08] text-xs text-white tabular-nums focus:outline-none focus:border-indigo-500"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        loading={addingItem}
                        disabled={!quickItemInput.trim()}
                      >
                        <Plus className="w-3.5 h-3.5" /> Add
                      </Button>
                    </div>
                  </form>
                  {mlItemPrediction &&
                    (mlItemPrediction.predictedPrice !== null ||
                      mlItemPrediction.categoryPrediction) && (
                      <div className="mt-2.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 text-zinc-200">
                          <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          <span>
                            <strong>On-Device ML:</strong>
                            {mlItemPrediction.predictedPrice !== null && (
                              <span className="ml-1 text-emerald-400 font-semibold tabular-nums">
                                Est. {mlItemPrediction.currency}{' '}
                                {mlItemPrediction.predictedPrice.toFixed(2)}
                                {mlItemPrediction.sampleSize > 0
                                  ? ` (EWMA from ${mlItemPrediction.sampleSize} past trip${
                                      mlItemPrediction.sampleSize === 1 ? '' : 's'
                                    })`
                                  : ''}
                              </span>
                            )}
                            {mlItemPrediction.predictedStore && (
                              <span className="ml-1.5 text-zinc-300">
                                • Typical store: <strong>{mlItemPrediction.predictedStore}</strong>
                              </span>
                            )}
                            {mlItemPrediction.categoryPrediction && (
                              <span className="ml-1.5 text-indigo-300">
                                • Category:{' '}
                                <strong>
                                  {mlItemPrediction.categoryPrediction.categoryName}
                                </strong>{' '}
                                ({Math.round(mlItemPrediction.categoryPrediction.confidence * 100)}
                                % NB)
                              </span>
                            )}
                          </span>
                        </div>
                        {mlItemPrediction.predictedPrice !== null &&
                          quickPrice.trim() === '' && (
                            <button
                              type="button"
                              onClick={() =>
                                setQuickPrice(String(mlItemPrediction.predictedPrice))
                              }
                              className="px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium cursor-pointer shrink-0"
                            >
                              Apply {mlItemPrediction.currency}{' '}
                              {mlItemPrediction.predictedPrice.toFixed(2)}
                            </button>
                          )}
                      </div>
                    )}

                  {/* Live Local Maldivian Shop Prices (Aguheyo & Agumagu / Ministry of Economic Development) */}
                  {localShopProducts.length > 0 && (
                    <div className="mt-3 p-3 rounded-xl bg-gradient-to-br from-emerald-500/[0.07] via-[#12141F] to-indigo-500/[0.05] border border-emerald-500/30 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
                          <Globe className="w-3.5 h-3.5" />
                          <span>
                            Live Maldivian Store Prices ({localShopProducts.length} results from Aguheyo & Agumagu)
                          </span>
                        </div>
                        <span className="text-[10px] text-zinc-400">Click to apply to cart</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {localShopProducts.map((prod) => (
                          <div
                            key={prod.id}
                            onClick={() => handleSelectLocalProduct(prod)}
                            className="p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] hover:border-emerald-500/50 hover:bg-white/[0.06] transition-all cursor-pointer flex flex-col justify-between gap-1.5 group"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white group-hover:text-emerald-300 transition-colors truncate">
                                  {prod.name}
                                </p>
                                {prod.nameDhivehi && (
                                  <p className="text-[11px] text-zinc-400 font-normal truncate mt-0.5" dir="rtl">
                                    {prod.nameDhivehi}
                                  </p>
                                )}
                              </div>
                              <span className="text-xs font-bold text-emerald-400 tabular-nums shrink-0">
                                {prod.currency} {prod.price.toFixed(2)}
                              </span>
                            </div>

                            <div className="flex items-center justify-between text-[10px] text-zinc-400 pt-1 border-t border-white/[0.04]">
                              <span className="truncate flex items-center gap-1 text-zinc-300">
                                <Store className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                                {prod.storeName}
                              </span>
                              {prod.unit && (
                                <span className="px-1.5 py-0.2 rounded bg-white/[0.05] text-zinc-400 shrink-0">
                                  {prod.unit}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] text-zinc-500 mt-1.5 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-indigo-400" />
                    Tip: You can also add items from Telegram anytime by sending{' '}
                    <code className="text-zinc-300 bg-white/[0.05] px-1 rounded">
                      /add Milk 45
                    </code>
                  </p>
                </Card>
              )}

              {/* Checklist Items */}
              <Card className="p-0 overflow-hidden">
                {selectedList.items.length === 0 ? (
                  <div className="py-12 px-4 text-center space-y-1.5">
                    <p className="text-sm font-medium text-zinc-300">
                      This shopping list is empty
                    </p>
                    <p className="text-xs text-zinc-500">
                      Use the quick-add bar above to add items and estimated prices.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {selectedList.items.map((item) => {
                      const effectiveUnitPrice =
                        item.actualPrice !== null && item.actualPrice !== undefined
                          ? item.actualPrice
                          : item.estimatedPrice;
                      const lineTotal = Number(
                        (effectiveUnitPrice * (item.quantity || 1)).toFixed(2)
                      );

                      return (
                        <div
                          key={item.id}
                          className={`p-3.5 flex items-center justify-between gap-3 transition-colors ${
                            item.isChecked
                              ? 'bg-emerald-500/[0.03]'
                              : 'hover:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => handleToggleItemCheck(selectedList, item)}
                              aria-label={`Mark ${item.name} as ${
                                item.isChecked ? 'unpicked' : 'picked'
                              }`}
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                                item.isChecked
                                  ? 'bg-emerald-500 border-emerald-500 text-black'
                                  : 'border-white/25 hover:border-indigo-400 bg-white/[0.02]'
                              }`}
                            >
                              {item.isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </button>

                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-xs sm:text-sm font-medium truncate ${
                                  item.isChecked
                                    ? 'line-through text-zinc-500'
                                    : 'text-white'
                                }`}
                              >
                                {item.name}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 mt-0.5">
                                <span>
                                  Qty:{' '}
                                  <strong className="text-zinc-300 tabular-nums">
                                    {item.quantity}
                                  </strong>
                                  {item.unit ? ` ${item.unit}` : ''}
                                </span>
                                <span>•</span>
                                <span>
                                  Unit:{' '}
                                  <strong className="text-zinc-300 tabular-nums">
                                    {formatCurrency(
                                      effectiveUnitPrice,
                                      selectedList.currency,
                                      hide
                                    )}
                                  </strong>
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Editable Price & Delete Controls */}
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                defaultValue={effectiveUnitPrice}
                                onBlur={(e) => {
                                  const nextVal = parseFloat(e.target.value);
                                  if (
                                    !isNaN(nextVal) &&
                                    nextVal >= 0 &&
                                    nextVal !== effectiveUnitPrice
                                  ) {
                                    handleUpdateItemPriceOrQty(
                                      selectedList.id,
                                      item.id,
                                      item.isChecked
                                        ? { actualPrice: nextVal }
                                        : { estimatedPrice: nextVal }
                                    );
                                  }
                                }}
                                title="Click to adjust unit price"
                                className="w-20 px-2 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] text-right text-xs font-semibold text-white tabular-nums focus:outline-none focus:border-indigo-500"
                              />
                              {item.quantity !== 1 && (
                                <span className="block text-[10px] text-zinc-400 tabular-nums mt-0.5">
                                  Total:{' '}
                                  {formatCurrency(
                                    lineTotal,
                                    selectedList.currency,
                                    hide
                                  )}
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteItem(selectedList.id, item.id)
                              }
                              title="Remove item"
                              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Shopping List Modal */}
      <Modal
        isOpen={listModalOpen}
        onClose={() => setListModalOpen(false)}
        title={editingList ? 'Edit Shopping List' : 'Create Shopping List'}
        subtitle="Link a store, currency, and expense category to preview budget impact."
      >
        <form onSubmit={handleSaveList} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-300 mb-1">List Name *</label>
              <input
                type="text"
                required
                value={listForm.name}
                onChange={(e) => setListForm({ ...listForm, name: e.target.value })}
                placeholder="e.g. Weekly Groceries"
                className="w-full px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-300 mb-1">
                Store / Merchant (Optional)
              </label>
              <input
                type="text"
                value={listForm.store}
                onChange={(e) => setListForm({ ...listForm, store: e.target.value })}
                placeholder="e.g. Redwave, Villa Mart, Amazon"
                className="w-full px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-zinc-300 mb-1">Currency</label>
              <select
                value={listForm.currency}
                onChange={(e) =>
                  setListForm({
                    ...listForm,
                    currency: e.target.value as 'MVR' | 'USD',
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
              >
                <option value="MVR">MVR</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-300 mb-1">Default Account</label>
              <select
                value={listForm.accountId}
                onChange={(e) =>
                  setListForm({ ...listForm, accountId: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
              >
                <option value="">Default Account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-300 mb-1">Budget Category</label>
              <select
                value={listForm.categoryId}
                onChange={(e) =>
                  setListForm({ ...listForm, categoryId: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
              >
                <option value="">General</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-300 mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={listForm.notes}
              onChange={(e) => setListForm({ ...listForm, notes: e.target.value })}
              placeholder="Optional notes for this shopping trip..."
              className="w-full px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setListModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingList}>
              {editingList ? 'Save Changes' : 'Create List'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* 1-Click Checkout to Transaction Modal */}
      <Modal
        isOpen={Boolean(checkoutModalList)}
        onClose={() => setCheckoutModalList(null)}
        title={
          checkoutModalList
            ? `Checkout "${checkoutModalList.name}"`
            : 'Checkout Shopping List'
        }
        subtitle="Deducts the cart total from your chosen account and records an itemized expense."
      >
        {checkoutModalList && (
          <form onSubmit={handleConfirmCheckout} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Items Being Checked Out</span>
                <span className="font-semibold text-white">
                  {checkoutModalList.checkedCount > 0
                    ? `${checkoutModalList.checkedCount} checked item(s)`
                    : `All ${checkoutModalList.totalCount} item(s)`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Payee / Store</span>
                <span className="font-semibold text-white">
                  {checkoutModalList.store || checkoutModalList.name}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-white/[0.06]">
                <span className="text-zinc-300 font-medium">Total Checkout Expense</span>
                <span className="text-base font-bold text-emerald-400 tabular-nums">
                  {formatCurrency(
                    checkoutModalList.checkedCount > 0
                      ? checkoutModalList.checkedTotal
                      : checkoutModalList.estimatedTotal,
                    checkoutModalList.currency,
                    hide
                  )}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-300 mb-1">Pay From Account</label>
                <select
                  value={checkoutAccountId}
                  onChange={(e) => setCheckoutAccountId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
                  required
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatCurrency(a.balance, a.currency, hide)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-zinc-300 mb-1">Expense Category</label>
                <select
                  value={checkoutCategoryId}
                  onChange={(e) => setCheckoutCategoryId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] cursor-pointer">
              <div>
                <span className="text-xs font-medium text-white block">
                  Keep list active & uncheck items after checkout
                </span>
                <span className="text-[11px] text-zinc-500">
                  Ideal for recurring weekly grocery lists you reuse every week
                </span>
              </div>
              <input
                type="checkbox"
                checked={resetAfterCheckout}
                onChange={(e) => setResetAfterCheckout(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
              />
            </label>

            <div>
              <label className="block text-xs text-zinc-300 mb-1">
                Receipt Note (Optional)
              </label>
              <input
                type="text"
                value={checkoutNotes}
                onChange={(e) => setCheckoutNotes(e.target.value)}
                placeholder="Leave blank to auto-fill with purchased item names"
                className="w-full px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setCheckoutModalList(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="emerald" loading={checkingOut}>
                <Receipt className="w-3.5 h-3.5" /> Confirm & Log Expense
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Shopping List Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(deleteTargetList)}
        onClose={() => setDeleteTargetList(null)}
        onConfirm={handleDeleteList}
        loading={deletingList}
        title="Delete Shopping List"
        message={`Delete "${deleteTargetList?.name}" and all its items?`}
      />
    </div>
  );
}
