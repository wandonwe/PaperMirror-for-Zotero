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
		secrets: loginManager,
		// Each call reads IOUtils / PathUtils when it runs, as the modules did (tests swap in fakes).
		files: {
			exists: path => IOUtils.exists(path),
			read: path => IOUtils.read(path),
			readJSON: path => IOUtils.readJSON(path),
			readUTF8: path => IOUtils.readUTF8(path),
			write: (path, data, options) => IOUtils.write(path, data, options),
			writeJSON: (path, value, options) => IOUtils.writeJSON(path, value, options),
			writeUTF8: (path, text, options) => IOUtils.writeUTF8(path, text, options),
			remove: (path, options) => IOUtils.remove(path, options),
			makeDirectory: (path, options) => IOUtils.makeDirectory(path, options),
			getChildren: path => IOUtils.getChildren(path),
			stat: async path => (IOUtils as unknown as { stat?(p: string): Promise<{ size?: number; lastModified?: number; type?: string }> }).stat?.(path),
			setPermissions: async (path, mode) => {
				await (IOUtils as unknown as { setPermissions?(p: string, m: number): Promise<void> }).setPermissions?.(path, mode);
			}
		},
		paths: {
			join: (...parts) => PathUtils.join(...parts),
			parent: path => PathUtils.parent(path),
			filename: path => PathUtils.filename(path),
			get tempDir() {
				return (PathUtils as unknown as { tempDir: string }).tempDir;
			},
			dataDir: () => Zotero.DataDirectory.dir
		}
	};
}
