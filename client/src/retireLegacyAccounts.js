import { createStore, promisifyRequest } from 'idb-keyval';

const useStore = createStore('keyval-store', 'keyval');
const marker = 'sandesh:retired:583ffef';

// Only this Sandesh installation retired its full set of accounts.
// Delete keys without reading message bodies, and commit the marker in
// the same transaction so another tab cannot erase a newly created login.
export async function retireLegacyAccounts(publishableKey) {
  if (publishableKey !== 'pk_test_' + btoa('strong-glider-5918.clerk.accounts.dev$').replace(/=+$/, '')) return;
  await useStore('readwrite', store => {
    const check = store.get(marker);
    check.onsuccess = () => {
      if (check.result === true) return;
      for (const name of ['olm', 'pin', 'device-password', 'login', 'reset-key', 'browser-id']) {
        const prefix = 'sandesh:' + name;
        store.delete(IDBKeyRange.bound(prefix + ':', prefix + ';', false, true));
      }
      store.delete('sandesh:unlock');
      store.put(true, marker);
    };
    return promisifyRequest(store.transaction);
  });
}
