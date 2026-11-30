import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  parseStatementCsv,
  detectCsvFormat,
  parseCsvTextToRows,
} from '../../client/src/utils/csvStatementParser.js';

describe('Bank Statement CSV Parser', () => {
  describe('Format Auto-Detection', () => {
    it('detects Bank of Maldives (BML) format from headers', () => {
      const bmlHeaders = [
        'Posted Date',
        'Effective Date',
        'Transaction Code Description',
        'Reference Number',
        'FT Reference Number',
        'Transaction Description 1',
        'Transaction Description 2',
        'Transaction Description 3',
        'Debit Amount',
        'Credit Amount',
        'Running Balance',
      ];
      assert.strictEqual(detectCsvFormat(bmlHeaders), 'BML');
    });

    it('detects Maldives Islamic Bank (MIB) format from headers', () => {
      const mibHeaders = [
        'POSTED DATE',
        'VALUE DATE',
        'TRANSACTION TYPE',
        'REFERENCE',
        'DESCRIPTION',
        'AMOUNT',
        'RUNNING BALANCE',
      ];
      assert.strictEqual(detectCsvFormat(mibHeaders), 'MIB');
    });

    it('falls back to STANDARD format for standard CSVs', () => {
      const standardHeaders = ['Date', 'Payee', 'Amount', 'Type', 'Category'];
      assert.strictEqual(detectCsvFormat(standardHeaders), 'STANDARD');
    });
  });

  describe('Bank of Maldives (BML) Statement Parsing', () => {
    it('parses Debit (Expense) and Credit (Income) with payee extraction and thousand commas', () => {
      const bmlCsv = [
        'Posted Date,Effective Date,Transaction Code Description,Reference Number,FT Reference Number,Transaction Description 1,Transaction Description 2,Transaction Description 3,Debit Amount,Credit Amount,Running Balance',
        '2026/11/01,2026/11/01,Transfer Credit,REF123456,FT123456\\B26,29-10-2026 22-04-35,SAMPLE SENDER,Internet Banking,,100.00,180.17',
        '2026/11/01,2026/11/01,Transfer Debit,REF234567,FT234567\\B26,29-10-2026 22-08-18,SAMPLE RECIPIENT,Internet Banking,50.00,,130.17',
        '2026/11/01,2026/11/01,Purchase,REF345678,FT345678\\B26,28-10-2026 747888,SAMPLE GROCERY MART,Male MV MV 261030,34.00,,96.17',
        '2026/11/01,2026/11/01,Transfer Credit,REF456789,FT456789\\B26,01-11-2026 21-26-46,SAMPLE PAYER,Internet Banking,,"1,000.00","1,096.17"',
        '2026/11/04,2026/11/04,Favara Debit,MALBIPS001,FT567890\\MV1,MIB - SAMPLE BENEFICIARY,99010310017566100,04-11-2026 12-42-06,"2,500.00",,100.00',
      ].join('\n');

      const result = parseStatementCsv(bmlCsv, 'AUTO');

      assert.strictEqual(result.detectedFormat, 'BML');
      assert.strictEqual(result.rows.length, 5);

      // Row 1: Transfer Credit
      assert.strictEqual(result.rows[0].payee, 'SAMPLE SENDER');
      assert.strictEqual(result.rows[0].type, 'INCOME');
      assert.strictEqual(result.rows[0].amount, 100);
      assert.strictEqual(result.rows[0].date.startsWith('2026-11-01'), true);

      // Row 2: Transfer Debit
      assert.strictEqual(result.rows[1].payee, 'SAMPLE RECIPIENT');
      assert.strictEqual(result.rows[1].type, 'EXPENSE');
      assert.strictEqual(result.rows[1].amount, 50);

      // Row 3: Purchase merchant
      assert.strictEqual(result.rows[2].payee, 'SAMPLE GROCERY MART');
      assert.strictEqual(result.rows[2].type, 'EXPENSE');
      assert.strictEqual(result.rows[2].amount, 34);

      // Row 4: Quoted amount "1,000.00"
      assert.strictEqual(result.rows[3].payee, 'SAMPLE PAYER');
      assert.strictEqual(result.rows[3].type, 'INCOME');
      assert.strictEqual(result.rows[3].amount, 1000);

      // Row 5: Favara Debit with account number in Desc 2
      assert.strictEqual(result.rows[4].payee, 'MIB - SAMPLE BENEFICIARY');
      assert.strictEqual(result.rows[4].type, 'EXPENSE');
      assert.strictEqual(result.rows[4].amount, 2500);

      assert.strictEqual(result.totalIncome, 1100);
      assert.strictEqual(result.totalExpense, 2584);
    });
  });

  describe('Maldives Islamic Bank (MIB) Statement Parsing', () => {
    it('parses signed amounts, extracts Favara payees, and skips opening balance row', () => {
      const mibCsv = [
        '"POSTED DATE","VALUE DATE","TRANSACTION TYPE",REFERENCE,DESCRIPTION,AMOUNT,"RUNNING BALANCE"',
        '"2025-06-01 00:00:00","2025-06-01 00:00:00","**B/F Balance",,,3100,3100',
        '"2025-06-02 00:00:00","2025-06-02 00:00:00","Favara Transfer Web",1-741055567,"02-06-2025 12-57-52 | MADVIPS20250602125748 56e6bf8e2a8 | BML - TEST USER, -",-500,2600',
        '"2025-06-02 00:00:00","2025-06-02 00:00:00","Favara Credit",1-741057457,"02-06-2025 13-14-51 | MALBIPS20250602081443 LS45R9IK1C3 | BML - TEST SENDER, Deposit ref.12345@IPS",500,3100',
        '"2025-06-17 00:00:00","2025-06-17 00:00:00","Internet banking transfer",1-48345214,"17-06-2025 02-21-32 | Sample Friend | -",-120,1670',
        '"2025-06-17 00:00:00","2025-06-17 00:00:00","Internet banking transfer",1-48394150,"17-06-2025 16-22-41 | Sample Business Pvt Ltd | -","-1,495",175',
        '"2025-07-01 00:00:00","2025-07-01 00:00:00",FaisaPay,1-49527834,"01-07-2025 15-13-36 | Telecom Provider Plc  |  Ref. 05446848@7",-21.6,153.4',
        '"2025-06-30 00:00:00","2025-06-30 00:00:00","Profit Distribution90103101248591001",1-353,"02-07-2025 04-09-53",4.3,157.7',
      ].join('\n');

      const result = parseStatementCsv(mibCsv, 'AUTO');

      assert.strictEqual(result.detectedFormat, 'MIB');
      // Skipped **B/F Balance row
      assert.strictEqual(result.skippedRows.length, 1);
      assert.strictEqual(result.rows.length, 6);

      // Row 1: Favara Transfer Web (-500)
      assert.strictEqual(result.rows[0].payee, 'BML - TEST USER');
      assert.strictEqual(result.rows[0].type, 'EXPENSE');
      assert.strictEqual(result.rows[0].amount, 500);

      // Row 2: Favara Credit (500)
      assert.strictEqual(result.rows[1].payee, 'BML - TEST SENDER');
      assert.strictEqual(result.rows[1].type, 'INCOME');
      assert.strictEqual(result.rows[1].amount, 500);

      // Row 3: Internet banking transfer (-120)
      assert.strictEqual(result.rows[2].payee, 'Sample Friend');
      assert.strictEqual(result.rows[2].type, 'EXPENSE');
      assert.strictEqual(result.rows[2].amount, 120);

      // Row 4: Quoted negative amount "-1,495"
      assert.strictEqual(result.rows[3].payee, 'Sample Business Pvt Ltd');
      assert.strictEqual(result.rows[3].type, 'EXPENSE');
      assert.strictEqual(result.rows[3].amount, 1495);

      // Row 5: FaisaPay (-21.6)
      assert.strictEqual(result.rows[4].payee, 'Telecom Provider Plc');
      assert.strictEqual(result.rows[4].type, 'EXPENSE');
      assert.strictEqual(result.rows[4].amount, 21.6);

      // Row 6: Profit Distribution (4.3)
      assert.strictEqual(result.rows[5].type, 'INCOME');
      assert.strictEqual(result.rows[5].amount, 4.3);
      assert.strictEqual(result.rows[5].payee.includes('Profit Distribution'), true);

      assert.strictEqual(result.totalIncome, 504.3);
      assert.strictEqual(result.totalExpense, 2136.6);
    });
  });
});
