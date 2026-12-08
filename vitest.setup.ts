import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// The UI suite runs heavy demo fixtures in parallel workers. On small machines a
// 1 s wait for the screen to update is too tight and makes tests flaky, so allow 4 s.
configure({ asyncUtilTimeout: 4000 });
