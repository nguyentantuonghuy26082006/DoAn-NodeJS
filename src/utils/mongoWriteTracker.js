const WRITE_QUERY_OPS = new Set([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findOneAndRemove'
]);

let installed = false;
const pendingOps = new Set();
let dirty = false;

function trackPromise(promise, markDirty = true) {
  if (markDirty) {
    dirty = true;
  }
  if (promise && typeof promise.then === 'function') {
    const tracked = Promise.resolve(promise).catch(() => {});
    pendingOps.add(tracked);
    tracked.finally(() => {
      pendingOps.delete(tracked);
    });
  }
  return promise;
}

function isSyncMetaQuery(q) {
  try {
    return q && q.model && q.model.collection && q.model.collection.name === 'app_sync_meta';
  } catch {
    return false;
  }
}

function isSyncMetaModelOrDoc(ctx) {
  try {
    if (!ctx) return false;
    if (ctx.collection && ctx.collection.name === 'app_sync_meta') return true;
    if (ctx.constructor && ctx.constructor.collection && ctx.constructor.collection.name === 'app_sync_meta') return true;
  } catch {
    return false;
  }
  return false;
}

function install(mongoose) {
  if (installed || !mongoose) return;
  installed = true;

  if (mongoose.Query && mongoose.Query.prototype && typeof mongoose.Query.prototype.exec === 'function') {
    const origExec = mongoose.Query.prototype.exec;
    mongoose.Query.prototype.exec = function () {
      if (this && WRITE_QUERY_OPS.has(this.op) && !isSyncMetaQuery(this)) {
        const res = origExec.apply(this, arguments);
        return trackPromise(res, true);
      }
      return origExec.apply(this, arguments);
    };
  }

  if (mongoose.Model && mongoose.Model.prototype && typeof mongoose.Model.prototype.save === 'function') {
    const origSave = mongoose.Model.prototype.save;
    mongoose.Model.prototype.save = function () {
      if (!isSyncMetaModelOrDoc(this)) {
        const res = origSave.apply(this, arguments);
        return trackPromise(res, true);
      }
      return origSave.apply(this, arguments);
    };
  }

  if (mongoose.Model && typeof mongoose.Model.create === 'function') {
    const origCreate = mongoose.Model.create;
    mongoose.Model.create = function () {
      if (!isSyncMetaModelOrDoc(this)) {
        const res = origCreate.apply(this, arguments);
        return trackPromise(res, true);
      }
      return origCreate.apply(this, arguments);
    };
  }

  if (mongoose.Model && typeof mongoose.Model.insertMany === 'function') {
    const origInsertMany = mongoose.Model.insertMany;
    mongoose.Model.insertMany = function () {
      if (!isSyncMetaModelOrDoc(this)) {
        const res = origInsertMany.apply(this, arguments);
        return trackPromise(res, true);
      }
      return origInsertMany.apply(this, arguments);
    };
  }

  if (mongoose.Model && typeof mongoose.Model.bulkWrite === 'function') {
    const origBulkWrite = mongoose.Model.bulkWrite;
    mongoose.Model.bulkWrite = function () {
      if (!isSyncMetaModelOrDoc(this)) {
        const res = origBulkWrite.apply(this, arguments);
        return trackPromise(res, true);
      }
      return origBulkWrite.apply(this, arguments);
    };
  }
}

async function drainPending(timeoutMs = 8000) {
  const deadline = Date.now() + Math.max(100, Number(timeoutMs) || 8000);
  while (pendingOps.size > 0 && Date.now() < deadline) {
    const batch = Array.from(pendingOps);
    const remaining = Math.max(50, deadline - Date.now());
    await Promise.race([
      Promise.allSettled(batch),
      new Promise(resolve => setTimeout(resolve, remaining))
    ]);
    await Promise.resolve();
  }
}

module.exports = {
  install,
  trackPromise,
  hasPending: () => pendingOps.size > 0,
  isDirty: () => dirty,
  hasWork: () => pendingOps.size > 0 || dirty,
  consumeDirty: () => {
    const was = dirty;
    dirty = false;
    return was;
  },
  drainPending
};

