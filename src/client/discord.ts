// The game inside Discord, as an Activity: Discord shows the page in a frame and serves it, and its socket,
// through its own address (<application id>.discordsays.com), which is what tells the page where it is.
// Everyone who opens the game in the same channel shares an instance, and the server keeps one room for
// each (src/server/server.ts), so there is no title menu, room code or link to pass on.
// In a browser none of this runs, and Discord's SDK is not even fetched.
export type Discord = {
  instance: string;
  // Opens Discord's own invite window. Resolves to false where this player can invite nobody.
  invite(): Promise<boolean>;
  // In a direct message there is no channel to invite anyone to.
  canInvite: boolean;
};

export function openDiscord(): Discord | null {
  const query = new URLSearchParams(location.search);
  const instance = query.get('instance_id');
  if (!instance || !query.has('frame_id')) return null;
  // Discord expects to hear from the game as it opens, so this does not wait to be asked for an invite.
  // The game plays on without an answer.
  const opened = import('@discord/embedded-app-sdk').then(async ({ DiscordSDK, RPCErrorCodes }) => {
    const sdk = new DiscordSDK(location.hostname.split('.')[0], { disableConsoleLogOverride: true });
    await sdk.ready();
    return { sdk, refused: [RPCErrorCodes.INVALID_CHANNEL, RPCErrorCodes.INVALID_PERMISSIONS] as number[] };
  });
  opened.catch((error: unknown) => console.warn('Discord did not answer', error));
  return {
    instance,
    canInvite: query.has('guild_id'),
    async invite() {
      const { sdk, refused } = await opened;
      try {
        await sdk.commands.openInviteDialog();
      } catch (error) {
        return !refused.includes((error as { code?: number }).code ?? 0);
      }
      return true;
    },
  };
}
