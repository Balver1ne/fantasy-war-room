// The engine worker the app will use: SQL (smaltql) and smaltdf registered, CSV/JSON import and export (@smaltdb/io)
// and registered files (@smaltdb/external). Vite builds it from the `new Worker(new URL(...))` call in main.ts.
import { defineWorker } from 'smaltdb/worker-runtime';
import { sqlLanguage } from '@smaltworks/smaltql';
import { dfLanguage } from '@smaltworks/smaltdf';
import io from '@smaltdb/io';
import external from '@smaltdb/external';

defineWorker({ languages: [sqlLanguage, dfLanguage], plugins: [io, external] });
