/**
 * TRACE 6.0 (iOS M1a) · the Zotero (Gecko) platform: the calls utils/prefs,
 * utils/logger and security/credentialStore made directly before, moved here
 * unchanged. Only this file and the other Zotero-only modules may name
 * Zotero.* / Services.* / Components.*.
 */
import type { Platform, SecretBackend, SecretEntry } from './platform';

const ORIGIN = 'chrome://zotero-bilingual-reader';
const REALM = 'PaperMirror API key';

function loginInfoContract(): any {
	return Components.classes['@mozilla.org/login-manager/loginInfo;1'].createInstance(Components.interfaces.nsILoginInfo);
}

const loginManager: SecretBackend<SecretEntry & Record<string, unknown>> = {
	search: () => Services.logins.searchLoginsAsync({ origin: ORIGIN, httpRealm: REALM }),
	add: async (username, password) => {
		const login = loginInfoContract();
		login.init(ORIGIN, null, REALM, username, password, '', '');
		await Services.logins.addLoginAsync(login);
	},
	modify: (existing, username, password) => {
		const updated = loginInfoContract();
		updated.init(ORIGIN, null, REALM, username, password, '', '');
		Services.logins.modifyLogin(existing, updated);
	},
	remove: existing => Services.logins.removeLogin(existing)
};

export function zoteroPlatform(): Platform {
	return {
		id: 'zotero',
		prefs: {
			get: key => Zotero.Prefs.get(key),
			set: (key, value) => Zotero.Prefs.set(key, value as never),
			clear: key => Zotero.Prefs.clear(key),
			observe: (key, handler) => Zotero.Prefs.registerObserver(key, handler),
			unobserve: id => Zotero.Prefs.unregisterObserver(id)
		},
		log: {
			error: line => {
				if (typeof Zotero !== 'undefined') Zotero.logError(line);
			},
			debug: (line, level) => {
				if (typeof Zotero !== 'undefined') Zotero.debug(line, level);
			}
		},
		secrets: loginManager
	};
}
