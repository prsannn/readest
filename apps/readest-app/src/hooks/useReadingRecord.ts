import { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { recordFrom, savedRecord, saveRecord, type ReadingRecord } from '@/services/goals/record';
import { StatisticsDb } from '@/services/statistics/statisticsDb';

// A book being closed is still writing its last minutes.
const READ_AGAIN_MS = 2000;

/** The reading time so far: what was saved at first, then what the statistics say. */
export const useReadingRecord = (): { record: ReadingRecord; isFresh: boolean } => {
  const { appService } = useEnv();
  const [state, setState] = useState(() => ({ record: savedRecord(), isFresh: false }));

  useEffect(() => {
    if (!appService) return;
    let cancelled = false;
    const load = async () => {
      const db = await StatisticsDb.open(appService);
      const record = recordFrom(await db.getQuarterHourDurations());
      if (cancelled) return;
      saveRecord(record);
      setState({ record, isFresh: true });
    };
    const read = () => {
      load().catch((err) => console.warn('Failed to read the reading time:', err));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    read();
    const again = setTimeout(read, READ_AGAIN_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(again);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [appService]);

  return state;
};
