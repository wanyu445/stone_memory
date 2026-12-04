// Read through the actual persistence seam so zstd and historical migrations
// remain owned by DSH. The caller supplies the current live Session.
export async function exportLogicalSession(ctx, session, signal) {
  signal.throwIfAborted();
  await ctx.sessions.flush(session);
  const handle = await ctx.sessionPersistence.open(session.id, "read", { signal });
  try {
    const { events } = await handle.read(0, undefined, { signal });
    signal.throwIfAborted();
    if (handle.header.id !== session.id) throw new Error("DSH persistence returned a different session");
    return [JSON.stringify(handle.header), ...events.map(event => JSON.stringify(event))].join("\n") + "\n";
  } finally {
    await handle.close();
  }
}
