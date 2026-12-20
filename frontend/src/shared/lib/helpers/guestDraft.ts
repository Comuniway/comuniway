// Bind the explicit "sign in to publish" action to the account that completed it in this tab.
export const guestTransferKey = 'comuniway:guest-post';
export const transferFor = (id: number) => guestTransferKey + ':' + id;

export function completeGuestTransfer(userId: number | null) {
  try {
    const draft = sessionStorage.getItem(guestTransferKey);
    if (userId && draft) sessionStorage.setItem(transferFor(userId), draft);
    sessionStorage.removeItem(guestTransferKey);
  } catch {
    // The guest's local copy remains available if tab storage is unavailable.
  }
}
