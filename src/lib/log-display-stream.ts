type DisplayUpdate = {
  expiresInMs?: number;
  updates?: [number, unknown][];
};

export async function readLogDisplay(ticket: string, visible: number[], signal: AbortSignal,
  receive: (message: DisplayUpdate) => void) {
  const response = await fetch('/api/query/display', {
    method: 'POST', signal, headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ticket, visible})
  });
  if (!response.ok || !response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (let frame = 0; frame < 3 && !signal.aborted;) {
      const {value, done} = await reader.read();
      if (done) break;
      pending += decoder.decode(value, {stream: true});
      if (pending.length > 512 * 1024) return;
      let end;
      while (frame < 3 && !signal.aborted && (end = pending.indexOf('\n')) !== -1) {
        receive(JSON.parse(pending.slice(0, end)));
        pending = pending.slice(end + 1);
        frame++;
      }
      // The server may keep the lease open for revocation after both batches.
      if (frame === 3 && !signal.aborted) await reader.read();
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
