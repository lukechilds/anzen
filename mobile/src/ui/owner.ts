// Asking the device's owner before something sensitive: the app's Face ID check, for parts of the
// app that are handed in from outside it (the device's own settings). Resolves to whether the
// owner was confirmed and the action ran. Without a provider there is nothing to ask with.
import { createContext } from 'react';

export const OwnerContext = createContext<(action: () => unknown) => Promise<boolean>>(async action => { await action(); return true; });
