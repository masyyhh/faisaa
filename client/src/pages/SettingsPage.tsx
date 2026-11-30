import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  User,
  Lock,
  Tag,
  Bell,
  Database,
  Download,
  Upload,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Bot,
  Send,
  Sparkles,
  Key,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api, { Category } from '../services/api';
import { Card, Button, Badge, Modal } from '../components/ui';
import { DynamicIcon } from '../utils/formatters';
import { isPwaStandalone } from '../utils/pwa';
import { CsvImportWizard } from '../features/transactions/CsvImportWizard';

export default function SettingsPage() {
  const navigate = useNavigate();
  const { user, updateProfile, deleteAccount, addToast, triggerDataRefresh, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = (searchParams.get('tab') || '').toUpperCase();
  const validTabs = ['PROFILE', 'SECURITY', 'CATEGORIES', 'NOTIFICATIONS', 'DATA'];
  const [activeTab, setActiveTabState] = useState(validTabs.includes(urlTab) ? urlTab : 'PROFILE');

  const setActiveTab = (tabId: string) => {
    setActiveTabState(tabId);
    setSearchParams({ tab: tabId.toLowerCase() }, { replace: true });
  };

  useEffect(() => {
    if (urlTab && validTabs.includes(urlTab) && urlTab !== activeTab) {
      setActiveTabState(urlTab);
    }
  }, [urlTab]);

  // Profile State
  const [profileForm, setProfileForm] = useState<{
    firstName: string;
    lastName: string;
    email: string;
    username: string;
    currency: string;
    secondaryCurrency: string;
    usdToMvrRate: number | string;
    dateFormat: string;
    theme: string;
    telegramEnabled: boolean;
    telegramBotToken: string;
    telegramChatId: string;
  }>({
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    email: user?.email || '',
    username: user?.username || '',
    currency: 'MVR',
    secondaryCurrency: 'USD',
    usdToMvrRate: user?.usdToMvrRate || 18.45,
    dateFormat: user?.dateFormat || 'MMM dd, yyyy',
    theme: user?.theme || 'dark',
    telegramEnabled: user?.telegramEnabled ?? true,
    telegramBotToken: user?.telegramBotToken || '',
    telegramChatId: user?.telegramChatId || '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [sendingBriefing, setSendingBriefing] = useState(false);
  const [settingUpWebhook, setSettingUpWebhook] = useState(false);
  const [simText, setSimText] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [linkingCode, setLinkingCode] = useState<string | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);

  // Sync profile form when user updates
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        email: user.email || '',
        username: user.username || '',
        usdToMvrRate: user.usdToMvrRate || 18.45,
        dateFormat: user.dateFormat || 'MMM dd, yyyy',
        theme: user.theme || 'dark',
        telegramEnabled: user.telegramEnabled ?? true,
        telegramBotToken: user.telegramBotToken || '',
        telegramChatId: user.telegramChatId || '',
      }));
    }
  }, [user]);

  // Password State
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingPw, setSavingPw] = useState(false);

  // Mobile App Passcode / Privacy Lock State
  const [pinEnabled, setPinEnabled] = useState(
    typeof window !== 'undefined' ? !!localStorage.getItem('faisaa_pin_hash') : false
  );
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Manual Telegram User ID State
  const [manualChatId, setManualChatId] = useState(user?.telegramChatId || '');
  const [savingManualChatId, setSavingManualChatId] = useState(false);

  // Delete Account State
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Categories State
  const [categories, setCategories] = useState<Category[]>([]);
  const [catForm, setCatForm] = useState({
    name: '',
    type: 'EXPENSE',
    color: '#8B5CF6',
    icon: 'tag',
  });

  const loadData = useCallback(async () => {
    try {
      const catRes = await api.get('/categories');
      if (catRes.data.success) setCategories(catRes.data.categories || []);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({
        ...profileForm,
        username: profileForm.username?.trim() ? profileForm.username.trim().toLowerCase() : null,
        currency: 'MVR',
        secondaryCurrency: 'USD',
        usdToMvrRate: Number(profileForm.usdToMvrRate) || 18.45,
      });
      triggerDataRefresh();
      addToast('Profile, MVR/USD rate & preferences saved!', 'success');
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendTelegramTest = async () => {
    setTestingTelegram(true);
    try {
      const { data } = await api.post('/notifications/telegram-test', {
        botToken: profileForm.telegramBotToken,
        chatId: profileForm.telegramChatId,
      });
      if (data.success) {
        addToast('Telegram test notification delivered to your Telegram chat!', 'success');
      }
    } catch (err: any) {
      addToast(
        err.response?.data?.message || 'Telegram test failed. Verify Bot Token and Chat ID.',
        'error'
      );
    } finally {
      setTestingTelegram(false);
    }
  };

  const handleSendDailyBriefing = async () => {
    setSendingBriefing(true);
    try {
      const { data } = await api.post('/notifications/send-briefing', {
        botToken: profileForm.telegramBotToken,
        chatId: profileForm.telegramChatId,
      });
      addToast(data.message || 'Daily briefing sent to Telegram & In-App!', 'success');
      triggerDataRefresh();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to generate briefing.', 'error');
    } finally {
      setSendingBriefing(false);
    }
  };

  const handleSetupWebhook = async () => {
    const promptUrl = window.prompt(
      'Enter your public HTTPS Faisaa Webhook URL (must be https):',
      `${window.location.origin}/api/telegram/webhook`
    );
    if (!promptUrl) return;

    setSettingUpWebhook(true);
    try {
      const { data } = await api.post('/telegram/setup-webhook', {
        webhookUrl: promptUrl,
        botToken: profileForm.telegramBotToken,
      });
      addToast(data.message || 'Telegram Webhook registered successfully!', 'success');
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to configure Telegram webhook.', 'error');
    } finally {
      setSettingUpWebhook(false);
    }
  };

  const handleSimulateCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simText.trim()) return;

    setSimulating(true);
    try {
      await api.post('/telegram/simulate', { text: simText });
      addToast(`Executed simulated Telegram command: "${simText}"!`, 'success');
      setSimText('');
      triggerDataRefresh();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Simulation error.', 'error');
    } finally {
      setSimulating(false);
    }
  };

  const handleGenerateLinkingCode = async () => {
    setGeneratingCode(true);
    try {
      const { data } = await api.post('/telegram/generate-link-code');
      setLinkingCode(data.code);
      addToast(data.message || '6-digit linking code generated!', 'success');
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to generate linking code.', 'error');
    } finally {
      setGeneratingCode(false);
    }
  };

  // Auto-detect when the linking code is entered in Telegram and notify the user
  useEffect(() => {
    if (!linkingCode) return;

    const interval = setInterval(async () => {
      try {
        const { data } = await api.get('/auth/me');
        if (data.success && data.user) {
          // Check if user's telegramChatId is set and the pending linking code was consumed
          if (data.user.telegramChatId && data.user.hasPendingTelegramLink === false) {
            setLinkingCode(null);
            setProfileForm((prev) => ({
              ...prev,
              telegramChatId: data.user.telegramChatId,
              telegramBotToken: data.user.telegramBotToken || prev.telegramBotToken,
            }));
            addToast('🎉 Telegram account successfully linked and verified!', 'success');
            refreshUser();
            triggerDataRefresh();
            clearInterval(interval);
          }
        }
      } catch {
        // Silent error while polling
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [linkingCode, addToast, refreshUser, triggerDataRefresh]);

  const handleSaveManualChatId = async () => {
    if (!manualChatId.trim()) {
      addToast('Please enter your numeric Telegram User ID.', 'error');
      return;
    }
    setSavingManualChatId(true);
    try {
      await updateProfile({
        telegramChatId: manualChatId.trim(),
        telegramEnabled: true,
      });
      setProfileForm((prev) => ({ ...prev, telegramChatId: manualChatId.trim() }));
      addToast('Telegram User ID linked successfully!', 'success');
      refreshUser();
      triggerDataRefresh();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Failed to link User ID.', 'error');
    } finally {
      setSavingManualChatId(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      addToast('New passwords do not match.', 'error');
      return;
    }
    setSavingPw(true);
    try {
      await api.put('/auth/password', {
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      addToast('Password changed successfully!', 'success');
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Password update failed.', 'error');
    } finally {
      setSavingPw(false);
    }
  };

  const handleSetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
      addToast('PIN must be exactly 4 numeric digits.', 'error');
      return;
    }
    if (newPin !== confirmPin) {
      addToast('PINs do not match.', 'error');
      return;
    }

    const encoder = new TextEncoder();
    const data = encoder.encode(`faisaa_salt_${newPin}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const pinHash = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

    localStorage.setItem('faisaa_pin_hash', pinHash);
    setPinEnabled(true);
    setNewPin('');
    setConfirmPin('');
    addToast('Security Passcode enabled successfully!', 'success');
  };

  const handleRemovePin = () => {
    localStorage.removeItem('faisaa_pin_hash');
    setPinEnabled(false);
    addToast('Security Passcode disabled.', 'info');
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError('');
    setDeletingAccount(true);
    try {
      await deleteAccount(deletePassword);
      setDeleteDialogOpen(false);
      navigate('/login');
    } catch (err: any) {
      setDeleteError(err.response?.data?.message || 'Failed to delete account. Please verify your password.');
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catForm.name.trim()) return;
    try {
      await api.post('/categories', catForm);
      addToast(`Category "${catForm.name}" created!`, 'success');
      setCatForm({ name: '', type: 'EXPENSE', color: '#8B5CF6', icon: 'tag' });
      await loadData();
      triggerDataRefresh();
    } catch {
      addToast('Failed to create category.', 'error');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      await api.delete(`/categories/${id}`);
      addToast('Category deleted.', 'info');
      await loadData();
      triggerDataRefresh();
    } catch {
      addToast('Failed to delete category.', 'error');
    }
  };

  const handleExportCSV = async () => {
    try {
      const res = await api.get('/data/export/csv', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'faisaa-transactions.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      addToast('CSV exported successfully!', 'success');
    } catch {
      addToast('CSV export failed.', 'error');
    }
  };

  const handleExportJSON = async () => {
    try {
      const { data } = await api.get('/data/export/json');
      const blob = new Blob([JSON.stringify(data.backup, null, 2)], {
        type: 'application/json',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'faisaa-backup.json');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      addToast('Full JSON backup downloaded!', 'success');
    } catch {
      addToast('JSON export failed.', 'error');
    }
  };

  const handleJSONRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const text = typeof evt.target?.result === 'string' ? evt.target.result : '';
        if (!text) return;
        const parsed = JSON.parse(text);
        const res = await api.post('/data/import/json', { backup: parsed });
        addToast(res.data.message || 'Backup restored!', 'success');
        triggerDataRefresh();
      } catch {
        addToast('Invalid JSON backup file.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const TABS = [
    { id: 'PROFILE', label: 'Profile & Currency', icon: User },
    { id: 'SECURITY', label: 'Security', icon: Lock },
    { id: 'CATEGORIES', label: 'Categories', icon: Tag },
    { id: 'NOTIFICATIONS', label: 'Notifications', icon: Bell },
    { id: 'DATA', label: 'Data Import / Export', icon: Database },
  ];

  return (
    <div className="space-y-6">
      <div className="pb-2 border-b border-white/[0.06]">
        <h1 className="text-xl sm:text-2xl font-bold text-white font-display tracking-tight">
          Workspace Settings
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Configure your MVR (Base) & USD ($) exchange rate, Telegram Bot alerts, categories, and backups.
        </p>
      </div>

      {/* Navigation Tabs */}
      <div className="inline-flex items-center gap-1 bg-white/[0.03] border border-white/[0.06] p-1 rounded-xl overflow-x-auto no-scrollbar max-w-full">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all shrink-0 whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'PROFILE' && (
        <Card className="max-w-2xl">
          <h3 className="text-base font-bold text-white mb-4">
            Profile, MVR/USD Currency & Display Preferences
          </h3>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">First Name</label>
                <input
                  type="text"
                  required
                  value={profileForm.firstName}
                  onChange={(e) => setProfileForm({ ...profileForm, firstName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Last Name</label>
                <input
                  type="text"
                  required
                  value={profileForm.lastName}
                  onChange={(e) => setProfileForm({ ...profileForm, lastName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={profileForm.email}
                  onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Username (@handle)</label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-semibold text-sm">@</span>
                  <input
                    type="text"
                    value={profileForm.username}
                    onChange={(e) => setProfileForm({ ...profileForm, username: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, '') })}
                    placeholder="alex"
                    maxLength={30}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="w-full pl-8 pr-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
                  />
                </div>
                <p className="text-[10px] text-slate-400 mt-1">Sign in using this @username or your email</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Base & Secondary Currency
                </label>
                <input
                  type="text"
                  disabled
                  value="Base: MVR • Secondary: USD ($)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs font-bold text-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Live Exchange Rate ($1 = MVR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={profileForm.usdToMvrRate}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, usdToMvrRate: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Interface Theme</label>
                <select
                  value={profileForm.theme}
                  onChange={(e) => setProfileForm({ ...profileForm, theme: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#181C2C] border border-white/[0.1] text-sm text-white"
                >
                  <option value="dark">Dark Fintech (Default)</option>
                  <option value="light">Clean White / Light Mode</option>
                </select>
              </div>
            </div>

            <div className="pt-2">
              <Button type="submit" loading={savingProfile}>
                Save Preferences
              </Button>
            </div>
          </form>
        </Card>
      )}

      {activeTab === 'SECURITY' && (
        <div className="space-y-6 max-w-xl">
          <Card>
            <h3 className="text-base font-bold text-white mb-4">Change Account Password</h3>
            <form onSubmit={handleSavePassword} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  placeholder="At least 10 characters (e.g. Strong@2026)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Must be at least 10 characters and include uppercase, lowercase, number, and symbol.
                </p>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={pwForm.confirmPassword}
                  onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-sm text-white"
                />
              </div>
              <Button type="submit" loading={savingPw}>
                Update Password
              </Button>
            </form>
          </Card>

          {/* Mobile Passcode & Privacy Lock Card */}
          <Card className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">Security Passcode</h3>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 border border-indigo-500/25">
                      Installed PWA Only
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Locks Faisaa with a 4-digit PIN when switching apps or reopening from your phone's Home Screen.
                  </p>
                </div>
              </div>
              {pinEnabled && (
                <Badge variant="success" className="shrink-0 text-[10px]">
                  Active
                </Badge>
              )}
            </div>

            {!isPwaStandalone() && (
              <div className="p-2.5 rounded-lg bg-indigo-500/5 border border-indigo-500/10 text-[11px] text-zinc-400 flex items-start gap-2">
                <span className="text-indigo-400 font-bold shrink-0">💡</span>
                <span>
                  This lock runs exclusively when you open Faisaa from your phone's Home Screen (PWA mode). Standard desktop or mobile browser tabs stay unlocked.
                </span>
              </div>
            )}

            {pinEnabled ? (
              <div className="pt-2 space-y-3 border-t border-white/[0.06]">
                <p className="text-xs text-zinc-300">
                  Passcode lock is active. You will be prompted for your PIN when reopening Faisaa or returning from background.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      window.dispatchEvent(new CustomEvent('faisaa:lock'));
                      addToast('App locked!', 'info');
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 border border-indigo-500/20 transition-colors cursor-pointer"
                  >
                    Test Lock Now
                  </button>
                  <button
                    type="button"
                    onClick={handleRemovePin}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 border border-rose-500/20 transition-colors cursor-pointer"
                  >
                    Disable Passcode
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSetPin} className="space-y-3 pt-2 border-t border-white/[0.06]">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">New 4-Digit PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      placeholder="••••"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full text-center tracking-widest text-lg font-bold px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Confirm PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      placeholder="••••"
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full text-center tracking-widest text-lg font-bold px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={newPin.length !== 4 || confirmPin.length !== 4}>
                    Enable Passcode Lock
                  </Button>
                </div>
              </form>
            )}
          </Card>

          {/* Danger Zone: Permanently Delete Account */}
          <Card className="border-rose-500/20 bg-rose-950/10 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-rose-200">Danger Zone: Delete Account</h3>
                <p className="text-xs text-rose-300/80 mt-1 leading-relaxed">
                  Permanently delete your account and all associated financial records. This action cannot be undone. All bank accounts, transactions, categories, budgets, and telegram settings will be wiped immediately.
                </p>
              </div>
            </div>

            <div className="pt-2">
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  setDeleteError('');
                  setDeletePassword('');
                  setDeleteDialogOpen(true);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                <Trash2 className="w-4 h-4 mr-1.5" /> Permanently Delete Account
              </Button>
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'CATEGORIES' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 h-fit">
            <h3 className="text-base font-bold text-white mb-4">Create Custom Category</h3>
            <form onSubmit={handleAddCategory} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Category Name</label>
                <input
                  type="text"
                  required
                  value={catForm.name}
                  onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                  placeholder="e.g. Side Hustle, Pet Care"
                  className="w-full px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Type</label>
                <select
                  value={catForm.type}
                  onChange={(e) => setCatForm({ ...catForm, type: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#181C2C] border border-white/[0.1] text-xs text-white"
                >
                  <option value="EXPENSE">Expense</option>
                  <option value="INCOME">Income</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Color</label>
                <input
                  type="color"
                  value={catForm.color}
                  onChange={(e) => setCatForm({ ...catForm, color: e.target.value })}
                  className="w-full h-9 rounded-xl bg-transparent cursor-pointer"
                />
              </div>
              <Button type="submit" className="w-full">
                <Plus className="w-4 h-4" /> Add Category
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8">
            <h3 className="text-base font-bold text-white mb-4">
              Your Income & Expense Categories ({categories.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-96 overflow-y-auto pr-1">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center"
                      style={{ backgroundColor: `${cat.color}20`, color: cat.color }}
                    >
                      <DynamicIcon name={cat.icon} className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-white">{cat.name}</p>
                      <Badge variant={cat.type === 'INCOME' ? 'success' : 'default'}>
                        {cat.type}
                      </Badge>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDeleteCategory(cat.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'NOTIFICATIONS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">Telegram Bot Notifications</h3>
                <p className="text-xs text-slate-400">
                  Receive instant Telegram alerts whenever transactions, currency exchanges, exchange rate changes, or budget warnings occur.
                </p>
              </div>
              <Badge variant={profileForm.telegramEnabled ? 'success' : 'default'}>
                {profileForm.telegramEnabled ? 'Active' : 'Disabled'}
              </Badge>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3">
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.07] cursor-pointer">
                <div>
                  <p className="text-sm font-semibold text-white">Enable Telegram Bot Alerts</p>
                  <p className="text-xs text-slate-400">
                    Push notifications to your configured Telegram Chat ID
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(profileForm.telegramEnabled)}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, telegramEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
              </label>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Telegram Bot Token</label>
                <input
                  type="text"
                  value={profileForm.telegramBotToken}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, telegramBotToken: e.target.value })
                  }
                  placeholder="8854737122:AAExL-MBGhKfPvRE33RKsQ8H9pYB3_2dWY4"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs text-slate-300">Telegram Chat ID</label>
                  {profileForm.telegramChatId ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                      Linked &amp; Verified
                    </span>
                  ) : null}
                </div>
                <input
                  type="text"
                  value={profileForm.telegramChatId}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, telegramChatId: e.target.value })
                  }
                  placeholder="e.g. 6744792618 or link via bot below"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button type="submit" loading={savingProfile}>
                  Save Telegram Settings
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={testingTelegram}
                  onClick={handleSendTelegramTest}
                >
                  Send Test Alert
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={sendingBriefing}
                  onClick={handleSendDailyBriefing}
                  className="bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 border-amber-500/30"
                >
                  <Sparkles className="w-3.5 h-3.5 mr-1 text-amber-400" /> Push Morning Briefing Now
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-4">
            <h3 className="text-base font-bold text-white">Automated Alert Rules</h3>
            {[
              {
                key: 'notifyBudgetAlerts',
                title: 'Monthly Budget Warnings',
                desc: 'Notify via In-App & Telegram when spending exceeds 80% or 100% of a category limit',
              },
              {
                key: 'notifyBillReminders',
                title: 'Upcoming & Overdue Bill Reminders',
                desc: 'Receive reminders 24 hours before bills and subscriptions are due',
              },
              {
                key: 'notifyGoalMilestones',
                title: 'Savings Goal Milestones',
                desc: 'Celebrate reaching 25%, 50%, 75%, and 100% of your financial goals',
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.07] cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{item.title}</p>
                  <p className="text-xs text-slate-400">{item.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean((user as any)?.[item.key])}
                  onChange={(e) => updateProfile({ [item.key]: e.target.checked } as any)}
                  className="w-4 h-4 accent-violet-600 rounded"
                />
              </label>
            ))}
          </Card>

          {/* Two-Way Telegram Bot & Simulator Card */}
          <Card className="lg:col-span-2 space-y-4 bg-gradient-to-br from-violet-950/20 to-[#101322] border-violet-500/20">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
                  <Bot className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Two-Way Telegram Expense Assistant</h3>
                  <p className="text-xs text-slate-400">
                    Log expenses and check balances straight from your Telegram chat without opening a browser.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={settingUpWebhook}
                onClick={handleSetupWebhook}
              >
                Auto-Register Webhook
              </Button>
            </div>

            {/* Account Linking with One-Time Code */}
            <div
              className={`p-4 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-all ${
                profileForm.telegramChatId
                  ? 'bg-emerald-500/10 border-emerald-500/20'
                  : 'bg-violet-500/10 border-violet-500/20'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`p-2 rounded-lg shrink-0 mt-0.5 sm:mt-0 ${
                    profileForm.telegramChatId
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : 'bg-violet-500/20 text-violet-300'
                  }`}
                >
                  {profileForm.telegramChatId ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <ShieldCheck className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-bold text-white">Secure Bot Account Linking</p>
                    {profileForm.telegramChatId && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        Verified &amp; Connected
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {profileForm.telegramChatId
                      ? `Linked to Telegram Chat ID ${profileForm.telegramChatId}. Send /balance or log expenses directly to your bot.`
                      : 'Generate a one-time 6-digit verification code and send /link <code> to your Telegram bot.'}
                  </p>
                  {linkingCode && (
                    <div className="mt-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-slate-300">Your linking code:</span>
                        <span className="px-2.5 py-1 rounded bg-violet-600/30 border border-violet-400/40 text-violet-200 font-mono font-bold tracking-widest text-sm select-all">
                          {linkingCode}
                        </span>
                        <span className="text-[10px] text-amber-300/90 font-medium">
                          Expires in 15 minutes (single-use)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-amber-300 font-medium">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                        </span>
                        <span>
                          Waiting for <code className="bg-white/10 px-1 py-0.5 rounded font-mono text-[11px]">/link {linkingCode}</code> in Telegram (auto-detecting)...
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <Button
                size="sm"
                variant={profileForm.telegramChatId ? 'secondary' : 'primary'}
                loading={generatingCode}
                onClick={handleGenerateLinkingCode}
                className="shrink-0 w-full sm:w-auto"
              >
                <Key className="w-3.5 h-3.5 mr-1" />
                {profileForm.telegramChatId
                  ? linkingCode
                    ? 'Regenerate Code'
                    : 'Link New Chat'
                  : linkingCode
                  ? 'Regenerate Code'
                  : 'Generate Link Code'}
              </Button>
            </div>

            {/* Direct Manual Telegram User ID Input */}
            <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-white">Direct Connect via User ID</p>
                <p className="text-[11px] text-zinc-400">
                  Already have your numeric User ID from @userinfobot? Enter it directly:
                </p>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  placeholder="e.g. 123456789"
                  value={manualChatId}
                  onChange={(e) => setManualChatId(e.target.value.trim())}
                  className="px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 w-full sm:w-44 font-mono"
                />
                <Button
                  size="sm"
                  loading={savingManualChatId}
                  onClick={handleSaveManualChatId}
                  className="shrink-0"
                >
                  Connect ID
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-2 text-xs">
                <p className="font-bold text-violet-300">Supported Natural Message Examples:</p>
                <ul className="space-y-1 text-slate-300">
                  <li>• <code className="text-emerald-400 bg-white/[0.05] px-1 rounded">50 coffee</code> → Logs MVR 50.00 Food & Dining</li>
                  <li>• <code className="text-emerald-400 bg-white/[0.05] px-1 rounded">120 lunch bml</code> → Logs from your BML account</li>
                  <li>• <code className="text-emerald-400 bg-white/[0.05] px-1 rounded">25 dinner usd</code> → Logs USD transaction</li>
                  <li>• <code className="text-emerald-400 bg-white/[0.05] px-1 rounded">+5000 salary</code> → Logs MVR 5,000 Income</li>
                  <li>• <code className="text-violet-400 bg-white/[0.05] px-1 rounded">/balance</code> → Instant check of all liquid balances</li>
                  <li>• <code className="text-violet-400 bg-white/[0.05] px-1 rounded">/today</code> → Today's transactions and total spend</li>
                  <li>• <code className="text-violet-400 bg-white/[0.05] px-1 rounded">/briefing</code> → Full morning financial summary</li>
                </ul>
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-3">
                <div>
                  <p className="text-xs font-bold text-white">Bot Command Simulator Sandbox</p>
                  <p className="text-[11px] text-slate-400">
                    Test how the bot parses your input right here:
                  </p>
                </div>

                <form onSubmit={handleSimulateCommand} className="flex gap-2">
                  <input
                    type="text"
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    placeholder="e.g. 50 coffee or /balance"
                    className="flex-1 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
                  />
                  <Button type="submit" size="sm" loading={simulating} disabled={!simText.trim()}>
                    <Send className="w-3.5 h-3.5 mr-1" /> Test
                  </Button>
                </form>
              </div>
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'DATA' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Export & Backup Card */}
          <Card className="space-y-4">
            <h3 className="text-base font-bold text-white">Export & Full JSON Backup</h3>
            <p className="text-xs text-slate-400">
              Download your complete transaction ledger in CSV format or export a portable JSON snapshot.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={handleExportCSV}>
                <Download className="w-4 h-4" /> Export Transactions (CSV)
              </Button>
              <Button variant="secondary" onClick={handleExportJSON}>
                <Download className="w-4 h-4" /> Full Workspace Backup (JSON)
              </Button>
            </div>

            <div className="pt-4 border-t border-white/[0.07]">
              <label className="block text-xs font-semibold text-white mb-2">
                Restore from JSON Backup
              </label>
              <input
                type="file"
                accept=".json"
                onChange={handleJSONRestoreFile}
                className="text-xs text-slate-400 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-violet-600/20 file:text-violet-300 hover:file:bg-violet-600/30 cursor-pointer"
              />
            </div>
          </Card>

          {/* Bank Statement & CSV Import Wizard */}
          <Card className="space-y-4">
            <div>
              <h3 className="text-base font-bold text-white">
                Bank Statement & CSV Import
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Import transactions directly from Bank of Maldives (BML), Maldives Islamic Bank (MIB), or standard CSV statement files with live preview, auto-categorization, and account selection.
              </p>
            </div>
            <CsvImportWizard />
          </Card>
        </div>
      )}

      {/* Delete Account Confirmation Modal */}
      <Modal
        isOpen={deleteDialogOpen}
        onClose={() => {
          if (!deletingAccount) {
            setDeleteDialogOpen(false);
            setDeletePassword('');
            setDeleteError('');
          }
        }}
        title="Permanently Delete Account"
        subtitle="This action is irreversible and cannot be recovered."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleDeleteAccount} className="space-y-4">
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 leading-relaxed flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>
              Are you sure you want to permanently delete your account? All accounts, transactions, budgets, bills, loans, and logs will be permanently erased.
            </span>
          </div>

          {deleteError && (
            <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {deleteError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Enter your password to confirm:
            </label>
            <input
              type="password"
              required
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={deletingAccount}
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeletePassword('');
                setDeleteError('');
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={deletingAccount}
              className="bg-rose-600 hover:bg-rose-700 text-white"
            >
              Yes, Permanently Delete
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
