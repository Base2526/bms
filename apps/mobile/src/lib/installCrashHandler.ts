import { installCrashHandler } from './crashReport';

// Imported first by index.js, so that a failure while the rest of the app loads is seen too.
installCrashHandler();
