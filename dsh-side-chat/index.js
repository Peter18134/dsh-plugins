/**
 * Host half of the Side Chat bundle.
 *
 * The side conversation is a real Session on the Host: the browser half asks the
 * Session controller to fork the current Session and then shows the fork inside
 * the right Sidebar. Nothing has to be registered here — installation only needs
 * a Loader row so the Client module system publishes the browser bundle.
 *
 * @module @local/dsh-side-chat
 */

/** Activate the Host row; all behavior is in `./client`. */
export function apply() {}
