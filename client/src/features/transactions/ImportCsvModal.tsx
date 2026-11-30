import React from 'react';
import { Modal } from '../../components/ui';
import { CsvImportWizard } from './CsvImportWizard';
import { CsvImportFormat } from '../../utils/csvStatementParser';

interface ImportCsvModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess?: () => void;
  defaultAccountId?: string;
}

export const ImportCsvModal: React.FC<ImportCsvModalProps> = ({
  isOpen,
  onClose,
  onImportSuccess,
  defaultAccountId,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Import Bank Statement / CSV Transactions"
      subtitle="Upload official statements from Bank of Maldives (BML), Maldives Islamic Bank (MIB), or standard Finora CSV files."
      maxWidth="max-w-3xl"
    >
      <div className="pt-2">
        <CsvImportWizard
          preselectedAccountId={defaultAccountId}
          onSuccess={() => {
            if (onImportSuccess) onImportSuccess();
            onClose();
          }}
          onCancel={onClose}
        />
      </div>
    </Modal>
  );
};
