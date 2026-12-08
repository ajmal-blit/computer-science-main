'use strict';

const { onRequest } = require('firebase-functions/v2/https');
const { createBackendApp } = require('../backend/server');

let cachedApp = null;

function getApp() {
  if (!cachedApp) {
    cachedApp = createBackendApp(process.env);
  }
  return cachedApp;
}

exports.portalApi = onRequest(
  {
    region: 'asia-southeast1',
    cors: false,
    maxInstances: 10
  },
  (req, res) => getApp().routeRequest(req, res)
);
