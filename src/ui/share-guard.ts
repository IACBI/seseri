/**
 * Paid services put the subscriber's key in the feed address, and a share link
 * carries that address. Whoever receives it listens on the sender's
 * subscription, which the listener has no way to know from a share button.
 */

import { carriesCredential } from '../feeds/credential-url';
import type { FeedRequest } from '../feeds/types';
import { confirmDialog } from './confirm';

/**
 * Run `share` for this feed, after asking when its link would hand over a key.
 * A public feed is shared synchronously: `navigator.share` and the clipboard
 * need the tap that got us here.
 */
export function shareFeedLink(req: FeedRequest, share: () => void): void {
  if (req.kind !== 'rss' || !carriesCredential(req.url)) {
    share();
    return;
  }
  void confirmDialog('confirm_share_private').then((ok) => {
    if (ok) share();
  });
}
