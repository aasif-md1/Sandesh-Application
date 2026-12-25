if (process.env.VERCEL_ENV === 'production') {
  try {
    const { validatePush } = await import('./push.js');
    await validatePush();
    console.log('FCM production validation passed');
  } catch (err) {
    // A temporary provider outage should not prevent a chat deployment.
    console.warn('FCM validation unavailable', err.host || err.name, err.status || '');
  }
}
