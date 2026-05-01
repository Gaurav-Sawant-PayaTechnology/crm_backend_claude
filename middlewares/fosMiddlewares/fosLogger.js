import { createLogger, format, transports } from 'winston';
import path from 'path';
import { fileURLToPath } from 'url';
import 'winston-daily-rotate-file';

// Get the current directory (__dirname equivalent in ES Modules)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const getFosLogger = (apiFeature) => {
  return createLogger({
    format: format.combine(
      format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      format.printf(({ timestamp, level, message }) => {
        return `[${timestamp}] [${level?.toUpperCase()}]:\n${message}\n`; // Plain text log format with new lines
      })
    ),
    transports: [
      new transports.DailyRotateFile({
        filename: path.join(__dirname, `../fosLogs/${apiFeature}-%DATE%.log`),
        datePattern: 'YYYY-MM-DD',
        maxFiles: null,
        zippedArchive: false,
      }),
    ],
  });
};

const formatBody = (body) => {
  return `{\n${JSON.stringify(body, null, 2).replace(/^{|}$/g, '')}\n}`;
};

export const fosLogRequest = (logger) => (req, res, next) => {
  const fullUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  const logMessage = `
  URL: ${fullUrl}
  Method: ${req.method}
  Body: ${formatBody(req.body)}
  `;

  // Start logging the request
  logger.info(`Request:\n${logMessage}`);

  // Capture the response body
  const originalSend = res.send;
  res.send = function (body) {
    const responseMessage = `
    Status: ${res.statusCode}
    Body: ${typeof body === 'object' ? formatBody(body) : body}
    `;
    logger.info(`Response:\n${responseMessage}`);
    originalSend.apply(res, arguments);
  };

  // Error handler to capture errors in the request
  res.on('finish', () => {
    if (res.statusCode >= 400) {
      const errorResponse = `
      Error Response:
      Status: ${res.statusCode}
      Body: ${res.body ? formatBody(res.body) : 'No body'}
      `;
      logger.error(errorResponse);
    }
  });
  next();
};
