import { detectCategoryFromPayee } from './categoryMatcher';

export type CsvImportFormat = 'AUTO' | 'STANDARD' | 'BML' | 'MIB';

export interface ParsedTransactionRow {
  date: string; // ISO date string (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss)
  rawDate: string;
  payee: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  category?: string;
  categoryId?: string;
  accountId?: string;
  description: string;
  notes?: string;
  currency?: string;
  reference?: string;
  runningBalance?: number;
}

export interface CsvParseResult {
  detectedFormat: 'STANDARD' | 'BML' | 'MIB';
  formatUsed: 'STANDARD' | 'BML' | 'MIB';
  rows: ParsedTransactionRow[];
  skippedRows: Array<{ index: number; reason: string; rawRow: Record<string, string> }>;
  errors: string[];
  totalIncome: number;
  totalExpense: number;
}

/**
 * Standard RFC-4180 compliant CSV text tokenizer supporting
 * quotes, commas, escaped quotes (""), and newlines inside quoted fields.
 */
export function parseCsvTextToRows(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentField += '"';
        i += 2;
        continue;
      } else if (char === '"') {
        inQuotes = false;
        i++;
        continue;
      } else {
        currentField += char;
        i++;
        continue;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
        i++;
        continue;
      } else if (char === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
        i++;
        continue;
      } else if (char === '\r') {
        if (nextChar === '\n') i++;
        currentRow.push(currentField.trim());
        if (currentRow.some((f) => f.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        i++;
        continue;
      } else if (char === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((f) => f.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        i++;
        continue;
      } else {
        currentField += char;
        i++;
        continue;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((f) => f.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

/**
 * Parses flexible date representations into standard YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss.
 */
export function parseDateString(rawDate: string, timeString?: string): string {
  const trimmed = (rawDate || '').trim().replace(/^"|"$/g, '');
  if (!trimmed) return new Date().toISOString();

  // Handle YYYY/MM/DD or YYYY-MM-DD (with optional time)
  const ymdMatch = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[\sT](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (ymdMatch) {
    const [, y, m, d, hh, mm, ss] = ymdMatch;
    const year = y;
    const month = m.padStart(2, '0');
    const day = d.padStart(2, '0');

    if (timeString) {
      const timeParsed = parseTimeComponent(timeString);
      if (timeParsed) {
        return `${year}-${month}-${day}T${timeParsed}`;
      }
    }

    if (hh !== undefined && mm !== undefined) {
      const seconds = (ss || '00').padStart(2, '0');
      return `${year}-${month}-${day}T${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:${seconds}`;
    }

    return `${year}-${month}-${day}`;
  }

  // Handle DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\sT](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmyMatch) {
    const [, d, m, y, hh, mm, ss] = dmyMatch;
    const year = y;
    const month = m.padStart(2, '0');
    const day = d.padStart(2, '0');

    if (timeString) {
      const timeParsed = parseTimeComponent(timeString);
      if (timeParsed) {
        return `${year}-${month}-${day}T${timeParsed}`;
      }
    }

    if (hh !== undefined && mm !== undefined) {
      const seconds = (ss || '00').padStart(2, '0');
      return `${year}-${month}-${day}T${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:${seconds}`;
    }

    return `${year}-${month}-${day}`;
  }

  // Fallback to standard Date.parse
  const parsed = Date.parse(trimmed);
  if (!isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }

  return new Date().toISOString();
}

/**
 * Extracts HH:mm:ss from formats like "22-04-35" or "12:57:52"
 */
function parseTimeComponent(timeStr: string): string | null {
  const match = timeStr.trim().match(/(\d{2})[-:](\d{2})(?:[-:](\d{2}))?/);
  if (!match) return null;
  const [, h, m, s] = match;
  return `${h}:${m}:${s || '00'}`;
}

/**
 * Clean numeric string removing quotes, currency symbols, and commas.
 */
export function cleanNumeric(val: any): number {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const s = String(val).replace(/["',$\s]/g, '').trim();
  const num = parseFloat(s);
  return isNaN(num) ? 0 : num;
}

/**
 * Detect format based on header columns.
 */
export function detectCsvFormat(headers: string[]): 'STANDARD' | 'BML' | 'MIB' {
  const normalized = headers.map((h) => h.toLowerCase().replace(/["\s_]/g, ''));

  // BML has: 'posteddate', 'transactioncodedescription', 'debitamount', 'creditamount', 'runningbalance', 'ftreferencenumber'
  const isBml =
    normalized.some((h) => h.includes('debitamount') || h.includes('creditamount')) ||
    normalized.some((h) => h.includes('transactioncodedescription')) ||
    normalized.some((h) => h.includes('ftreferencenumber')) ||
    (normalized.some((h) => h.includes('posteddate')) && normalized.some((h) => h.includes('transactiondescription')));

  if (isBml) return 'BML';

  // MIB has: 'transactiontype', 'amount', 'runningbalance', 'posteddate', 'valuedate'
  const isMib =
    normalized.some((h) => h.includes('transactiontype')) &&
    (normalized.some((h) => h.includes('runningbalance')) || normalized.some((h) => h.includes('amount')));

  if (isMib) return 'MIB';

  return 'STANDARD';
}

/**
 * Parses Bank of Maldives (BML) CSV statement.
 */
export function parseBmlStatement(
  headers: string[],
  rawRows: string[][],
  categories: Array<{ id: string; name: string; type?: string }> = [],
  selectedAccountId?: string
): { rows: ParsedTransactionRow[]; skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }>; errors: string[] } {
  const parsedRows: ParsedTransactionRow[] = [];
  const skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }> = [];
  const errors: string[] = [];

  const lowerHeaderMap: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = h.toLowerCase().replace(/["\s_]/g, '');
    lowerHeaderMap[key] = i;
  });

  const getCol = (cols: string[], ...variants: string[]): string => {
    for (const v of variants) {
      const idx = lowerHeaderMap[v.toLowerCase().replace(/["\s_]/g, '')];
      if (idx !== undefined && cols[idx] !== undefined) {
        return cols[idx].trim();
      }
    }
    return '';
  };

  rawRows.forEach((cols, idx) => {
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = cols[i] || '';
    });

    const postedDate = getCol(cols, 'Posted Date', 'PostedDate', 'Date');
    const effectiveDate = getCol(cols, 'Effective Date', 'EffectiveDate');
    const txCode = getCol(cols, 'Transaction Code Description', 'TransactionCodeDescription', 'Type');
    const refNum = getCol(cols, 'Reference Number', 'ReferenceNumber');
    const ftRef = getCol(cols, 'FT Reference Number', 'FTReferenceNumber');
    const desc1 = getCol(cols, 'Transaction Description 1', 'TransactionDescription1');
    const desc2 = getCol(cols, 'Transaction Description 2', 'TransactionDescription2');
    const desc3 = getCol(cols, 'Transaction Description 3', 'TransactionDescription3');
    const debitStr = getCol(cols, 'Debit Amount', 'DebitAmount', 'Debit');
    const creditStr = getCol(cols, 'Credit Amount', 'CreditAmount', 'Credit');
    const balanceStr = getCol(cols, 'Running Balance', 'RunningBalance', 'Balance');

    const debitAmt = cleanNumeric(debitStr);
    const creditAmt = cleanNumeric(creditStr);

    if (debitAmt <= 0 && creditAmt <= 0) {
      skipped.push({
        index: idx + 2,
        reason: 'Zero or missing amount in both Debit and Credit columns.',
        rawRow: rowObj,
      });
      return;
    }

    const isExpense = debitAmt > 0;
    const amount = isExpense ? debitAmt : creditAmt;
    const type: 'INCOME' | 'EXPENSE' = isExpense ? 'EXPENSE' : 'INCOME';

    // Extract exact time from description if present (e.g., "29-10-2026 22-04-35" or "04-11-2026 12-42-06")
    let timeComponent: string | undefined;
    const timeMatch1 = desc1.match(/\d{2}-\d{2}-\d{4}\s+(\d{2}-\d{2}-\d{2})/);
    const timeMatch3 = desc3.match(/\d{2}-\d{2}-\d{4}\s+(\d{2}-\d{2}-\d{2})/);
    if (timeMatch1) timeComponent = timeMatch1[1];
    else if (timeMatch3) timeComponent = timeMatch3[1];

    const isoDate = parseDateString(postedDate || effectiveDate, timeComponent);

    // Extract Payee
    let payee = '';
    const desc1IsDateTime = /^\d{2}[-/]\d{2}[-/]\d{4}/.test(desc1);
    const desc2IsNumeric = /^\d{6,}$/.test(desc2.replace(/\s/g, ''));

    if (desc1IsDateTime) {
      // e.g. desc1 = "29-10-2026 22-04-35" or "28-10-2026 747888", desc2 is the merchant/payee
      payee = desc2 || desc3 || txCode;
    } else if (desc1 && desc2IsNumeric) {
      // e.g. desc1 = "MIB - FAHEEMA HASSAN", desc2 = "99010310017566100" (Account)
      payee = desc1;
    } else if (desc2 && desc2 !== 'Internet Banking' && desc2 !== '-') {
      payee = desc2;
    } else if (desc1 && desc1 !== '-') {
      payee = desc1;
    } else {
      payee = txCode || 'BML Transaction';
    }

    // Clean payee string
    payee = payee.trim().replace(/^["']|["']$/g, '');

    // Build comprehensive description and notes
    const descParts: string[] = [];
    if (txCode) descParts.push(txCode);
    if (refNum) descParts.push(`Ref: ${refNum}`);
    if (ftRef) descParts.push(`FT: ${ftRef}`);

    const noteParts: string[] = [];
    if (desc1 && desc1 !== payee) noteParts.push(desc1);
    if (desc2 && desc2 !== payee && desc2 !== '-') noteParts.push(desc2);
    if (desc3 && desc3 !== '-') noteParts.push(desc3);

    // Auto-detect category
    const catSuggestion = detectCategoryFromPayee(payee, categories, {}, type);

    parsedRows.push({
      date: isoDate,
      rawDate: postedDate || effectiveDate,
      payee: payee || 'BML Transaction',
      amount,
      type,
      accountId: selectedAccountId,
      category: catSuggestion?.categoryName,
      categoryId: catSuggestion?.categoryId,
      description: descParts.join(' • ') || 'BML Bank Statement',
      notes: noteParts.join(' | ') || undefined,
      reference: refNum || ftRef || undefined,
      runningBalance: balanceStr ? cleanNumeric(balanceStr) : undefined,
    });
  });

  return { rows: parsedRows, skipped, errors };
}

/**
 * Parses Maldives Islamic Bank (MIB) CSV statement.
 */
export function parseMibStatement(
  headers: string[],
  rawRows: string[][],
  categories: Array<{ id: string; name: string; type?: string }> = [],
  selectedAccountId?: string
): { rows: ParsedTransactionRow[]; skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }>; errors: string[] } {
  const parsedRows: ParsedTransactionRow[] = [];
  const skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }> = [];
  const errors: string[] = [];

  const lowerHeaderMap: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = h.toLowerCase().replace(/["\s_]/g, '');
    lowerHeaderMap[key] = i;
  });

  const getCol = (cols: string[], ...variants: string[]): string => {
    for (const v of variants) {
      const idx = lowerHeaderMap[v.toLowerCase().replace(/["\s_]/g, '')];
      if (idx !== undefined && cols[idx] !== undefined) {
        return cols[idx].trim();
      }
    }
    return '';
  };

  rawRows.forEach((cols, idx) => {
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = cols[i] || '';
    });

    const postedDate = getCol(cols, 'POSTED DATE', 'Posted Date', 'PostedDate', 'Date');
    const valueDate = getCol(cols, 'VALUE DATE', 'Value Date', 'ValueDate');
    const txType = getCol(cols, 'TRANSACTION TYPE', 'Transaction Type', 'TransactionType', 'Type');
    const ref = getCol(cols, 'REFERENCE', 'Reference');
    const desc = getCol(cols, 'DESCRIPTION', 'Description');
    const amountStr = getCol(cols, 'AMOUNT', 'Amount');
    const balanceStr = getCol(cols, 'RUNNING BALANCE', 'Running Balance', 'RunningBalance', 'Balance');

    // Skip brought forward / opening balance rows
    if (
      txType.toLowerCase().includes('b/f balance') ||
      txType.toLowerCase().includes('opening balance') ||
      txType.includes('**')
    ) {
      skipped.push({
        index: idx + 2,
        reason: 'Skipped opening balance row (**B/F Balance).',
        rawRow: rowObj,
      });
      return;
    }

    if (!amountStr) {
      skipped.push({
        index: idx + 2,
        reason: 'Row has no amount.',
        rawRow: rowObj,
      });
      return;
    }

    // In MIB: negative amounts are Expense (e.g. -500), positive amounts are Income (e.g. 500, 4.3)
    const rawAmt = parseFloat(String(amountStr).replace(/["',$\s]/g, ''));
    if (isNaN(rawAmt) || rawAmt === 0) {
      skipped.push({
        index: idx + 2,
        reason: `Invalid amount value "${amountStr}".`,
        rawRow: rowObj,
      });
      return;
    }

    const type: 'INCOME' | 'EXPENSE' = rawAmt < 0 ? 'EXPENSE' : 'INCOME';
    const amount = Math.abs(rawAmt);

    // MIB Description parser
    // Format: "02-06-2025 12-57-52 | MADVIPS20250602125748 56e6bf8e2a8 | BML - MOHD.MASEEH, -"
    // or: "17-06-2025 02-21-32 | Mariyam Nadha | -"
    // or: "01-07-2025 15-13-36 | Ooredoo Maldives Plc | Ref. 05446848@7"
    // or: "02-07-2025 04-09-53"
    const pipeParts = (desc || '').split('|').map((s) => s.trim().replace(/^"|"$/g, ''));

    let timeComponent: string | undefined;
    if (pipeParts[0] && /^\d{2}-\d{2}-\d{4}\s+(\d{2}-\d{2}-\d{2})/.test(pipeParts[0])) {
      const tm = pipeParts[0].match(/\d{2}-\d{2}-\d{4}\s+(\d{2}-\d{2}-\d{2})/);
      if (tm) timeComponent = tm[1];
    }

    const isoDate = parseDateString(postedDate || valueDate, timeComponent);

    let payee = '';
    const noteParts: string[] = [];

    if (pipeParts.length >= 3) {
      const part1 = pipeParts[1];
      const part2 = pipeParts[2];

      const isFavaraIpsRef = /^(MADVIPS|MALBIPS|[A-Z0-9]{15,})/i.test(part1);

      if (isFavaraIpsRef) {
        // part2 holds the payee & memo, e.g. "BML - MOHD.MASEEH, -" or "BML - MOHAMED MASEEH, Deposit ref..."
        noteParts.push(`Favara Ref: ${part1}`);
        const commaIdx = part2.indexOf(',');
        if (commaIdx !== -1) {
          payee = part2.substring(0, commaIdx).trim();
          const memo = part2.substring(commaIdx + 1).trim();
          if (memo && memo !== '-') noteParts.push(memo);
        } else {
          payee = part2;
        }
      } else {
        // e.g. part1 is "Mariyam Nadha" or "Ooredoo Maldives Plc"
        payee = part1;
        if (part2 && part2 !== '-') noteParts.push(part2);
      }
    } else if (pipeParts.length === 2) {
      payee = pipeParts[1];
    } else {
      // Single part or timestamp only: check transaction type
      // e.g. "Profit Distribution90103101248591001" -> "Profit Distribution"
      const cleanType = txType.replace(/\d{6,}$/, '').trim();
      if (/profit distribution/i.test(cleanType)) {
        payee = 'Maldives Islamic Bank (Profit Distribution)';
      } else {
        payee = cleanType || 'MIB Transaction';
      }
    }

    // Clean payee string
    payee = payee.trim().replace(/^["']|["']$/g, '');
    if (!payee || payee === '-') {
      payee = txType.replace(/\d{6,}$/, '').trim() || 'MIB Transaction';
    }

    if (ref) noteParts.push(`Ref: ${ref}`);

    // Auto-detect category
    const catSuggestion = detectCategoryFromPayee(payee, categories, {}, type);

    parsedRows.push({
      date: isoDate,
      rawDate: postedDate || valueDate,
      payee,
      amount,
      type,
      accountId: selectedAccountId,
      category: catSuggestion?.categoryName,
      categoryId: catSuggestion?.categoryId,
      description: txType || 'MIB Bank Statement',
      notes: noteParts.join(' • ') || undefined,
      reference: ref || undefined,
      runningBalance: balanceStr ? cleanNumeric(balanceStr) : undefined,
    });
  });

  return { rows: parsedRows, skipped, errors };
}

/**
 * Parses Standard Finora / Faisaa CSV statement.
 */
export function parseStandardStatement(
  headers: string[],
  rawRows: string[][],
  categories: Array<{ id: string; name: string; type?: string }> = [],
  selectedAccountId?: string
): { rows: ParsedTransactionRow[]; skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }>; errors: string[] } {
  const parsedRows: ParsedTransactionRow[] = [];
  const skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }> = [];
  const errors: string[] = [];

  const lowerHeaderMap: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = h.toLowerCase().replace(/["\s_]/g, '');
    lowerHeaderMap[key] = i;
  });

  const getCol = (cols: string[], ...variants: string[]): string => {
    for (const v of variants) {
      const idx = lowerHeaderMap[v.toLowerCase().replace(/["\s_]/g, '')];
      if (idx !== undefined && cols[idx] !== undefined) {
        return cols[idx].trim();
      }
    }
    return '';
  };

  rawRows.forEach((cols, idx) => {
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = cols[i] || '';
    });

    const dateStr = getCol(cols, 'Date', 'TransactionDate', 'PostedDate');
    const payeeStr = getCol(cols, 'Payee', 'Merchant', 'Description', 'Name');
    const amountStr = getCol(cols, 'Amount', 'Total');
    const rawType = getCol(cols, 'Type', 'TransactionType');
    const catStr = getCol(cols, 'Category');
    const descStr = getCol(cols, 'Description', 'Notes', 'Memo');

    const amt = cleanNumeric(amountStr);
    if (amt <= 0) {
      errors.push(`Row ${idx + 2}: Invalid or missing amount "${amountStr}"`);
      return;
    }

    const upperType = rawType.toUpperCase();
    const type: 'INCOME' | 'EXPENSE' = upperType === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const payee = payeeStr || 'Standard Transaction';
    const isoDate = parseDateString(dateStr);

    let categoryId: string | undefined;
    let categoryName = catStr || undefined;
    if (catStr) {
      const matched = categories.find((c) => c.name.toLowerCase() === catStr.toLowerCase());
      if (matched) {
        categoryId = matched.id;
        categoryName = matched.name;
      }
    } else {
      const autoCat = detectCategoryFromPayee(payee, categories, {}, type);
      if (autoCat) {
        categoryId = autoCat.categoryId;
        categoryName = autoCat.categoryName;
      }
    }

    parsedRows.push({
      date: isoDate,
      rawDate: dateStr,
      payee,
      amount: amt,
      type,
      accountId: selectedAccountId,
      category: categoryName,
      categoryId,
      description: descStr || 'Imported Transaction',
      notes: descStr || undefined,
    });
  });

  return { rows: parsedRows, skipped, errors };
}

/**
 * Universal Statement Parser Dispatcher
 */
export function parseStatementCsv(
  csvContent: string,
  preferredFormat: CsvImportFormat = 'AUTO',
  categories: Array<{ id: string; name: string; type?: string }> = [],
  selectedAccountId?: string
): CsvParseResult {
  const rows = parseCsvTextToRows(csvContent);

  if (rows.length < 2) {
    return {
      detectedFormat: 'STANDARD',
      formatUsed: 'STANDARD',
      rows: [],
      skippedRows: [],
      errors: ['CSV file must contain a header row and at least 1 data row.'],
      totalIncome: 0,
      totalExpense: 0,
    };
  }

  const headers = rows[0].map((h) => h.replace(/^["']|["']$/g, '').trim());
  const dataRows = rows.slice(1);

  const detectedFormat = detectCsvFormat(headers);
  const formatUsed: 'STANDARD' | 'BML' | 'MIB' =
    preferredFormat === 'AUTO' ? detectedFormat : preferredFormat;

  let parseOutcome: {
    rows: ParsedTransactionRow[];
    skipped: Array<{ index: number; reason: string; rawRow: Record<string, string> }>;
    errors: string[];
  };

  switch (formatUsed) {
    case 'BML':
      parseOutcome = parseBmlStatement(headers, dataRows, categories, selectedAccountId);
      break;
    case 'MIB':
      parseOutcome = parseMibStatement(headers, dataRows, categories, selectedAccountId);
      break;
    case 'STANDARD':
    default:
      parseOutcome = parseStandardStatement(headers, dataRows, categories, selectedAccountId);
      break;
  }

  const totalIncome = parseOutcome.rows
    .filter((r) => r.type === 'INCOME')
    .reduce((sum, r) => sum + r.amount, 0);

  const totalExpense = parseOutcome.rows
    .filter((r) => r.type === 'EXPENSE')
    .reduce((sum, r) => sum + r.amount, 0);

  return {
    detectedFormat,
    formatUsed,
    rows: parseOutcome.rows,
    skippedRows: parseOutcome.skipped,
    errors: parseOutcome.errors,
    totalIncome: Number(totalIncome.toFixed(2)),
    totalExpense: Number(totalExpense.toFixed(2)),
  };
}
