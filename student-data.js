/* Deliberately empty: private student records are never bundled into public JavaScript.
   Student profile and result data are loaded from Firebase only after authenticated,
   rules-enforced access. No offline credentials or local roster fallback is permitted. */
(function () {
  'use strict';
  window.CSLocalData = Object.freeze({
    getStudent: function () { return null; },
    getAllStudents: function () { return {}; }
  });
}());
