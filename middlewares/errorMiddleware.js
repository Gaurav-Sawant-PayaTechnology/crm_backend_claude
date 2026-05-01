// Global Error Handling Middleware
function errorHandler(err, req, res, next) {
  console.error('Error:', err.stack); // Log the error stack trace for debugging

  // Respond to the client with a generic error message
  res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error',
    error:
      process.env.NODE_ENV == 'production' || process.env.NODE_ENV == 'sandbox' ? null : err.stack, // Do not expose stack trace in production
  });
}

export default errorHandler;
