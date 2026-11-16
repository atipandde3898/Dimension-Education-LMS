import { useEffect, useMemo, useState } from 'react';
import type { Profile } from '../../types/database';
import { readSessionDraft, writeSessionDraft } from '../../utils/formDraft';
import { SmeBatchDetailView } from './SmeBatchDetailView';
import { SmeBatchesView } from './SmeBatchesView';
import { SmeLayout, type SmeBreadcrumb } from './SmeLayout';

interface SmePortalProps {
  userId: string;
  profile: Profile;
  onLogout: () => void;
  loggingOut?: boolean;
}

interface StoredSmeNav {
  selectedBatchId: string | null;
  selectedBatchCode: string | null;
}

function getSmeNavKey(userId: string) {
  return `de_sme_nav_${userId}`;
}

export function SmePortal({
  userId,
  profile,
  onLogout,
  loggingOut = false,
}: SmePortalProps) {
  const initialNav = useMemo(
    () => readSessionDraft<StoredSmeNav>(getSmeNavKey(userId)),
    [userId],
  );
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(
    () => initialNav?.selectedBatchId ?? null,
  );
  const [selectedBatchCode, setSelectedBatchCode] = useState<string | null>(
    () => initialNav?.selectedBatchCode ?? null,
  );

  useEffect(() => {
    writeSessionDraft<StoredSmeNav>(getSmeNavKey(userId), {
      selectedBatchId,
      selectedBatchCode,
    });
  }, [userId, selectedBatchId, selectedBatchCode]);

  const breadcrumbs = useMemo<SmeBreadcrumb[]>(() => {
    if (!selectedBatchId) {
      return [{ label: 'My Batches' }];
    }
    return [
      {
        label: 'My Batches',
        onClick: () => {
          setSelectedBatchId(null);
          setSelectedBatchCode(null);
        },
      },
      { label: selectedBatchCode ?? 'Batch Details' },
    ];
  }, [selectedBatchId, selectedBatchCode]);

  return (
    <SmeLayout
      profile={profile}
      breadcrumbs={breadcrumbs}
      isBatchDetailOpen={Boolean(selectedBatchId)}
      onNavigateMyBatches={() => {
        setSelectedBatchId(null);
        setSelectedBatchCode(null);
      }}
      onLogout={onLogout}
      loggingOut={loggingOut}
    >
      {selectedBatchId ? (
        <SmeBatchDetailView
          batchId={selectedBatchId}
          userId={userId}
          onBack={() => {
            setSelectedBatchId(null);
            setSelectedBatchCode(null);
          }}
          onBatchCodeLoaded={setSelectedBatchCode}
        />
      ) : (
        <SmeBatchesView
          userId={userId}
          onSelectBatch={(b) => {
            setSelectedBatchCode(b.batch_code);
            setSelectedBatchId(b.id);
          }}
        />
      )}
    </SmeLayout>
  );
}
