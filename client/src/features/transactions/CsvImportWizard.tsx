import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Upload,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Building2,
  FileSpreadsheet,
  Sparkles,
  ArrowRight,
  Info,
  X,
  RefreshCw,
} from 'lucide-react';
import api, { Account, Category } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Badge, Card, InstitutionLogo } from '../../components/ui';
import { formatCurrency, formatDate } from '../../utils/formatters';
import {
  parseStatementCsv,
  CsvImportFormat,
  ParsedTransactionRow,
  CsvParseResult,
} from '../../utils/csvStatementParser';

interface CsvImportWizardProps {
  onSuccess?: () => void;
  onCancel?: () => void;
  preselectedAccountId?: string;
  compact?: boolean;
}

export const CsvImportWizard: React.FC<CsvImportWizardProps> = ({
  onSuccess,
  onCancel,
  preselectedAccountId,
  compact = false,
}) => {
  const { user, addToast, triggerDataRefresh } = useAuth();

  const [format, setFormat] = useState<CsvImportFormat>('AUTO');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>(preselectedAccountId || '');
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState<string>('');
  const [parseResult, setParseResult] = useState<CsvParseResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Load accounts and categories
  const loadPrerequisites = useCallback(async () => {
    try {
      const [accRes, catRes] = await Promise.all([
        api.get('/accounts'),
        api.get('/categories'),
      ]);
      if (accRes.data.success) {
        const accList: Account[] = accRes.data.accounts || [];
        setAccounts(accList);
        if (!selectedAccountId && accList.length > 0) {
          const def = accList.find((a) => a.isDefault && a.isActive) || accList[0];
          setSelectedAccountId(def.id);
        }
      }
      if (catRes.data.success) {
        setCategories(catRes.data.categories || []);
      }
    } catch {
      // Ignore
    }
  }, [selectedAccountId]);

  useEffect(() => {
    loadPrerequisites();
  }, [loadPrerequisites]);

  // When format changes or account changes or raw text updates, re-parse
  const reparse = useCallback(
    (text: string, currentFmt: CsvImportFormat, accId: string) => {
      if (!text.trim()) {
        setParseResult(null);
        return;
      }
      const res = parseStatementCsv(text, currentFmt, categories, accId);
      setParseResult(res);
      setCurrentPage(1);

      // Auto-switch account to matching institution if available and format changed
      if (accId) return;
      if (res.detectedFormat === 'BML') {
        const bmlAcc = accounts.find(
          (a) =>
            a.name.toLowerCase().includes('bml') ||
            a.institution?.toLowerCase().includes('bml') ||
            a.name.toLowerCase().includes('bank of maldives')
        );
        if (bmlAcc) setSelectedAccountId(bmlAcc.id);
      } else if (res.detectedFormat === 'MIB') {
        const mibAcc = accounts.find(
          (a) =>
            a.name.toLowerCase().includes('mib') ||
            a.institution?.toLowerCase().includes('mib') ||
            a.name.toLowerCase().includes('maldives islamic bank')
        );
        if (mibAcc) setSelectedAccountId(mibAcc.id);
      }
    },
    [categories, accounts]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    setFile(selected);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = typeof evt.target?.result === 'string' ? evt.target.result : '';
      setRawText(text);
      reparse(text, format, selectedAccountId);
    };
    reader.readAsText(selected);
  };

  const handleFormatChange = (newFmt: CsvImportFormat) => {
    setFormat(newFmt);
    if (rawText) {
      // Suggest account match based on manual format selection
      if (newFmt === 'BML') {
        const bmlAcc = accounts.find(
          (a) =>
            a.name.toLowerCase().includes('bml') ||
            a.institution?.toLowerCase().includes('bml') ||
            a.name.toLowerCase().includes('bank of maldives')
        );
        if (bmlAcc) setSelectedAccountId(bmlAcc.id);
      } else if (newFmt === 'MIB') {
        const mibAcc = accounts.find(
          (a) =>
            a.name.toLowerCase().includes('mib') ||
            a.institution?.toLowerCase().includes('mib') ||
            a.name.toLowerCase().includes('maldives islamic bank')
        );
        if (mibAcc) setSelectedAccountId(mibAcc.id);
      }
      reparse(rawText, newFmt, selectedAccountId);
    }
  };

  const handleAccountChange = (accId: string) => {
    setSelectedAccountId(accId);
    if (rawText) {
      reparse(rawText, format, accId);
    }
  };

  const handleReset = () => {
    setFile(null);
    setRawText('');
    setParseResult(null);
    setCurrentPage(1);
  };

  const handleImportSubmit = async () => {
    if (!parseResult || parseResult.rows.length === 0) return;

    setIsSubmitting(true);
    try {
      // Ensure each row has the selected account ID
      const rowsWithAccount = parseResult.rows.map((r) => ({
        ...r,
        accountId: r.accountId || selectedAccountId,
      }));

      const { data } = await api.post('/data/import/csv', {
        rows: rowsWithAccount,
        defaultAccountId: selectedAccountId,
      });

      addToast(
        data.message || `Successfully imported ${parseResult.rows.length} transactions!`,
        'success'
      );
      handleReset();
      triggerDataRefresh();
      if (onSuccess) onSuccess();
    } catch (err: any) {
      addToast(err.response?.data?.message || 'Import failed. Please check the CSV rows.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const targetAccount = useMemo(() => {
    return accounts.find((a) => a.id === selectedAccountId);
  }, [accounts, selectedAccountId]);

  const targetCurrency = targetAccount?.currency || user?.currency || 'MVR';

  // Format label helper
  const getFormatDisplay = (fmt: string) => {
    switch (fmt) {
      case 'BML':
        return { label: 'Bank of Maldives (BML)', badge: 'BML', color: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
      case 'MIB':
        return { label: 'Maldives Islamic Bank (MIB)', badge: 'MIB', color: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
      default:
        return { label: 'Standard Finora CSV', badge: 'Standard', color: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' };
    }
  };

  // Pagination for preview
  const totalRows = parseResult?.rows.length || 0;
  const totalPages = Math.ceil(totalRows / pageSize);
  const displayedRows = useMemo(() => {
    if (!parseResult) return [];
    const start = (currentPage - 1) * pageSize;
    return parseResult.rows.slice(start, start + pageSize);
  }, [parseResult, currentPage, pageSize]);

  return (
    <div className="space-y-4">
      {/* Format Selector Pills */}
      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-2">
          Select Bank / Statement Format
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            { id: 'AUTO', label: 'Auto-Detect', desc: 'Detect from headers' },
            { id: 'BML', label: 'Bank of Maldives', desc: 'BML Statement CSV' },
            { id: 'MIB', label: 'Maldives Islamic Bank', desc: 'MIB Statement CSV' },
            { id: 'STANDARD', label: 'Standard CSV', desc: 'Date, Payee, Amount' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => handleFormatChange(f.id as CsvImportFormat)}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                format === f.id
                  ? 'bg-indigo-600/15 border-indigo-500/50 text-white shadow-xs'
                  : 'bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold block">{f.label}</span>
                {format === f.id && <Sparkles className="w-3.5 h-3.5 text-indigo-400" />}
              </div>
              <span className="text-[10px] text-zinc-500 block mt-0.5">{f.desc}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Target Account Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
        <div>
          <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
            Target Destination Account
          </label>
          <div className="relative">
            <select
              value={selectedAccountId}
              onChange={(e) => handleAccountChange(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#111218] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency}) {acc.isDefault ? '★ Default' : ''}
                </option>
              ))}
            </select>
          </div>
          <p className="text-[11px] text-zinc-500 mt-1">
            Imported transactions and balance delta will apply to this account.
          </p>
        </div>

        {/* Format guide note */}
        <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] text-xs text-zinc-400 space-y-1">
          <p className="font-semibold text-zinc-200 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            {format === 'BML' && 'BML Statement Import'}
            {format === 'MIB' && 'MIB Statement Import'}
            {format === 'STANDARD' && 'Standard CSV Import'}
            {format === 'AUTO' && 'Auto-Detect Statement Mode'}
          </p>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {format === 'BML' &&
              'Parses Posted Date, Debit/Credit columns, and extract payees from Internet Banking, Purchase, & Favara lines.'}
            {format === 'MIB' &&
              'Parses Transaction Type, signed Amount (+Income, -Expense), and parses Favara / narration payees.'}
            {format === 'STANDARD' &&
              'Parses standard headers: Date, Payee, Amount, Type (Income/Expense), and Category.'}
            {format === 'AUTO' &&
              'Upload your exported statement from BML Internet Banking or MIB FaisaNet; the system will detect the format automatically.'}
          </p>
        </div>
      </div>

      {/* File Upload Zone */}
      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
          Upload Bank Statement (.csv)
        </label>
        <div className="flex flex-col sm:flex-row items-center gap-3">
          <label className="flex-1 w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-white/[0.15] hover:border-indigo-500/50 bg-white/[0.02] hover:bg-white/[0.04] text-xs text-zinc-300 transition-colors cursor-pointer group">
            <Upload className="w-4 h-4 text-zinc-400 group-hover:text-indigo-400 transition-colors" />
            <span className="font-medium truncate">
              {file ? file.name : 'Choose or drop a .csv bank statement file'}
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {file && (
            <Button variant="ghost" size="sm" onClick={handleReset} title="Clear file">
              <X className="w-4 h-4 mr-1" /> Reset
            </Button>
          )}
        </div>
      </div>

      {/* Parse Errors / Validation Warnings */}
      {parseResult && parseResult.errors.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300 space-y-1">
          <p className="font-bold flex items-center gap-1.5 text-rose-200">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" /> CSV Validation Errors:
          </p>
          {parseResult.errors.map((e, idx) => (
            <p key={idx} className="text-[11px] leading-relaxed">
              • {e}
            </p>
          ))}
        </div>
      )}

      {/* Skipped Rows Banner (e.g. B/F Balance) */}
      {parseResult && parseResult.skippedRows.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-semibold block">
              Skipped {parseResult.skippedRows.length} non-transaction row
              {parseResult.skippedRows.length > 1 ? 's' : ''}:
            </span>
            <span className="text-[11px] text-amber-400/90 block mt-0.5">
              {parseResult.skippedRows[0]?.reason}
              {parseResult.skippedRows.length > 1 && ` (+${parseResult.skippedRows.length - 1} more)`}
            </span>
          </div>
        </div>
      )}

      {/* Parse Result Summary & Preview Table */}
      {parseResult && parseResult.rows.length > 0 && (
        <div className="space-y-3 pt-2">
          {/* Header Summary & Stats */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                  getFormatDisplay(parseResult.formatUsed).color
                }`}
              >
                {getFormatDisplay(parseResult.formatUsed).badge} Format
              </span>

              <span className="text-xs text-zinc-300 font-medium">
                <strong className="text-white font-bold">{parseResult.rows.length}</strong> transactions ready
              </span>

              {targetAccount && (
                <span className="text-xs text-zinc-400 flex items-center gap-1">
                  → to <strong className="text-zinc-200">{targetAccount.name}</strong>
                </span>
              )}
            </div>

            {/* Income & Expense Totals */}
            <div className="flex items-center gap-3 text-xs">
              <span className="text-emerald-400 font-semibold tabular-nums">
                +{formatCurrency(parseResult.totalIncome, targetCurrency)}
              </span>
              <span className="text-rose-400 font-semibold tabular-nums">
                -{formatCurrency(parseResult.totalExpense, targetCurrency)}
              </span>
            </div>
          </div>

          {/* Table Preview */}
          <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.04] text-zinc-400 font-semibold border-b border-white/[0.06]">
                <tr>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Payee / Description</th>
                  <th className="p-2.5">Type</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {displayedRows.map((r, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                    <td className="p-2.5 text-zinc-300 whitespace-nowrap tabular-nums">
                      {formatDate(r.date, user?.dateFormat)}
                    </td>
                    <td className="p-2.5 min-w-[180px] max-w-[240px]">
                      <p className="font-semibold text-white truncate">{r.payee}</p>
                      {r.description && r.description !== r.payee && (
                        <p className="text-[10px] text-zinc-500 truncate">{r.description}</p>
                      )}
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          r.type === 'INCOME'
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/25'
                        }`}
                      >
                        {r.type}
                      </span>
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      {r.category ? (
                        <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 text-[10px]">
                          {r.category}
                        </span>
                      ) : (
                        <span className="text-[10px] text-zinc-500 italic">Uncategorized</span>
                      )}
                    </td>
                    <td className="p-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                      <span className={r.type === 'INCOME' ? 'text-emerald-400' : 'text-zinc-200'}>
                        {r.type === 'INCOME' ? '+' : '-'}
                        {formatCurrency(r.amount, targetCurrency)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination & Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="text-xs text-zinc-400">
              Showing {(currentPage - 1) * pageSize + 1}–
              {Math.min(currentPage * pageSize, totalRows)} of {totalRows} transactions
              {totalPages > 1 && (
                <span className="ml-2 inline-flex gap-1">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 text-zinc-300 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 text-zinc-300 cursor-pointer"
                  >
                    Next
                  </button>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              {onCancel && (
                <Button variant="secondary" size="sm" onClick={onCancel}>
                  Cancel
                </Button>
              )}
              <Button
                size="sm"
                variant="emerald"
                loading={isSubmitting}
                onClick={handleImportSubmit}
              >
                <Upload className="w-3.5 h-3.5 mr-1" />
                Confirm & Import {totalRows} Transactions
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
