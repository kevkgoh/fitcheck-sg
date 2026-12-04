export type GymCapacity = {
  id: string;
  name: string;
  capacityPercentage: number;
  isClosed: boolean;
};

export type GymRefreshErrorCode = 'browser_run_limit' | 'unavailable';

export type GymRefreshStatus = {
  attemptedAt: string;
  lastSuccessAt?: string;
  error?: GymRefreshErrorCode;
};

export type GymSnapshot = {
  updatedAt: string;
  fetchedAt: string;
  stale: boolean;
  gyms: GymCapacity[];
  refreshStatus?: GymRefreshStatus;
};

export function gymRefreshErrorMessage(code: GymRefreshErrorCode): string {
  if (code === 'browser_run_limit') {
    return 'Cloudflare Browser Run hit its daily limit (10 minutes). Showing the last saved gym data; automatic refresh will resume after the limit resets.';
  }
  return 'The latest ActiveSG refresh failed. Showing the last saved gym data; please check ActiveSG for the latest status.';
}
