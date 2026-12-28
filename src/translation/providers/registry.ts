/**
 * The engine's services plus the plugin's own free engines (Microsoft, Google).
 * Those two are ported from old-immersive-translate (MPL-2.0), so they stay in
 * the plugin and are registered with the engine from here.
 */
import { registerProviders } from 'trace-pdf/translate/providers/registry';
import { bingFreeProvider } from './bingFree';
import { googleFreeProvider } from './googleFree';

registerProviders([bingFreeProvider, googleFreeProvider]);

export { getProvider, listProviders } from 'trace-pdf/translate/providers/registry';
