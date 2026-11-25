/**
 * Reconcile a cached online Publisher Channel inspection with the current local
 * Unified Full state. Inspection results are cached, but local state can change
 * after a successful sync; these UI flags must therefore be calculated per request.
 */
export function reconcileUnifiedRemoteStatus(remote, localStatus) {
  const localId = localStatus?.current?.unifiedId;
  const remoteId = remote?.unifiedId;
  const downloaded = Boolean(localStatus?.loaded && typeof localId === 'string'
    && localId.length > 0 && localId === remoteId);

  const remoteSequence = remote?.publisher?.sequence;
  const acceptedSequence = Number(localStatus?.acceptedSequence ?? 0);
  const pointerRefreshNeeded = Number.isSafeInteger(remoteSequence)
    && remoteSequence > acceptedSequence;

  return { ...remote, downloaded, pointerRefreshNeeded };
}
