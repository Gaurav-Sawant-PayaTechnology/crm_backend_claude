import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import dotenv from 'dotenv';
import { validateRequiredFields } from '../../utils/utils.js';
import winston from 'winston';
dotenv.config();
//Insert into global log

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/success.log',
      level: 'info',
    }),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
  ],
});

export const logGlobalEvent = async ({
  application,
  correlation_id,
  session_id,
  user_id,
  user_role,
  ip_address,
  device_info,
  event_type,
  entity_type,
  entity_id,
  action,
  request_data,
  response_data,
  status_code,
  duration_ms,
  error_message,
  old_values,
  new_values,
  changed_by,
  remarks,
  source,
  severity = 'INFO',
}) => {
  const environment = process.env.NODE_ENV || 'development';
  const toSqlValue = (value) => {
    if (value === undefined || value === null) return null;

    if (typeof value === 'string') return value;

    if (value instanceof Error) {
      return value.stack || value.message;
    }

    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };

  try {
    const pool = await connectToDatabase();

    await pool
      .request()
      .input('application', sql.VarChar(100), application)
      .input('environment', sql.VarChar(50), environment)
      .input('event_type', sql.VarChar(50), event_type)
      .input('correlation_id', sql.NVarChar(50), toSqlValue(correlation_id))
      .input('session_id', sql.NVarChar(50), toSqlValue(session_id))
      .input('user_role', sql.VarChar(100), toSqlValue(user_role))
      .input('ip_address', sql.VarChar(50), toSqlValue(ip_address))
      .input('entity_type', sql.VarChar(100), toSqlValue(entity_type))
      .input('entity_id', sql.VarChar(100), toSqlValue(entity_id))
      .input('changed_by', sql.NVarChar(50), toSqlValue(changed_by))
      .input('source', sql.VarChar(50), toSqlValue(source))
      .input('severity', sql.VarChar(20), toSqlValue(severity))
      .input('device_info', sql.NVarChar(sql.MAX), toSqlValue(device_info))
      .input('action', sql.NVarChar(sql.MAX), toSqlValue(action))
      .input('request_data', sql.NVarChar(sql.MAX), toSqlValue(request_data))
      .input('response_data', sql.NVarChar(sql.MAX), toSqlValue(response_data))
      .input('error_message', sql.NVarChar(sql.MAX), toSqlValue(error_message))
      .input('old_values', sql.NVarChar(sql.MAX), toSqlValue(old_values))
      .input('new_values', sql.NVarChar(sql.MAX), toSqlValue(new_values))
      .input('remarks', sql.NVarChar(sql.MAX), toSqlValue(remarks))
      .input('user_id', sql.Int, user_id ?? null)
      .input('status_code', sql.Int, status_code ?? null)
      .input('duration_ms', sql.Int, duration_ms ?? null).query(`
        INSERT INTO global_logs(
          application, environment, correlation_id, session_id,
          user_id, user_role, ip_address, device_info,
          event_type, entity_type, entity_id, action,
          request_data, response_data, status_code, duration_ms, error_message,
          old_values, new_values, changed_by, remarks,
          source, severity
        ) VALUES (
          @application,@environment,@correlation_id,@session_id,
          @user_id,@user_role,@ip_address,@device_info,
          @event_type,@entity_type,@entity_id,@action,
          @request_data,@response_data,@status_code,@duration_ms,@error_message,
          @old_values,@new_values,@changed_by,@remarks,
          @source,@severity
        )
      `);
  } catch (err) {
    console.error('Failed to log global event:', err);
  }
};
//get data from global log using entity type(table name), entity id(table id)
export const getGlobalLogsByTableAndId = async (req, res) => {
  const { table_name, table_id, page, pageSize } = req.body;

  const fieldValidation = await validateRequiredFields(
    req.body,
    ['table_name', 'table_id'],
    '',
    'getGlobalLogsByTableAndId',
    logger
  );

  if (!fieldValidation?.success) {
    return res.status(400).json(fieldValidation);
  }

  try {
    const pool = await connectToDatabase();

    let offset = 0;
    let limit;

    // If page and pageSize are not provided, fetch all records
    if (!page && !pageSize) {
      limit = 'ALL';
    } else {
      offset = (page - 1) * pageSize;
      limit = pageSize;
    }

    const logsResult = await pool
      .request()
      .input('entity_type', sql.VarChar, table_name)
      .input('entity_id', sql.Int, table_id)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize).query(`
        SELECT 
          gl.log_id,
          gl.application,
          gl.environment,
          gl.correlation_id,
          gl.session_id,
          gl.user_id,
          gl.user_role,
          gl.ip_address,
          gl.device_info,
          gl.event_type,
          gl.entity_type,
          gl.entity_id,
          gl.action,
          gl.request_data,
          gl.response_data,
          gl.status_code,
          gl.duration_ms,
          gl.error_message,
          gl.old_values,
          gl.new_values,
          gl.changed_by,
          gl.remarks,
          gl.source,
          gl.severity,
          gl.timestamp,
          au.first_name + ' ' + au.last_name AS user_name
        FROM global_logs gl 
        join admin_users au on gl.user_id = au.id
        WHERE entity_type = @entity_type AND entity_id = @entity_id
        ORDER BY timestamp DESC
         ${limit === 'ALL' ? '' : 'OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY'}
      `);

    // Get total count for pagination
    const countResult = await pool
      .request()
      .input('entity_type', sql.VarChar, table_name)
      .input('entity_id', sql.Int, table_id).query(`
        SELECT COUNT(*) as totalCount 
        FROM global_logs
        WHERE entity_type = @entity_type AND entity_id = @entity_id
      `);

    // Transform into a cleaner format
    const cleanLogs = logsResult?.recordset?.map((log) => {
      let oldValues, newValues, requestData, responseData;
      try {
        oldValues = log.old_values ? JSON.parse(log.old_values) : null;
      } catch {
        oldValues = log.old_values;
      }
      try {
        newValues = log.new_values ? JSON.parse(log.new_values) : null;
      } catch {
        newValues = log.new_values;
      }
      try {
        requestData = log.request_data ? JSON.parse(log.request_data) : null;
      } catch {
        requestData = log.request_data;
      }
      try {
        responseData = log.response_data ? JSON.parse(log.response_data) : null;
      } catch {
        responseData = log.response_data;
      }

      return {
        log_id: log.log_id,
        timestamp: log.timestamp,
        user_role: log.user_role,
        user_id: log.user_id,
        action: log.action,
        event_type: log.event_type,
        entity: { type: log.entity_type, id: log.entity_id },
        old_values: oldValues,
        new_values: newValues,
        request: requestData,
        response: responseData,
        status_code: log.status_code,
        source: log.source,
        severity: log.severity,
        ip_address: log.ip_address,
        device_info: log.device_info,
        user_name: log.user_name,
      };
    });

    return res.status(200).json({
      success: true,
      message: 'Logs fetched successfully',
      data: cleanLogs,
      totalRecords: countResult?.recordset[0]?.totalCount,
    });
  } catch (err) {
    console.error('Error fetching global logs:', err);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: err.message,
    });
  }
};

export const getGlobalLogsByTable = async (req, res) => {
  const { table_name, page, pageSize } = req.body;

  const fieldValidation = await validateRequiredFields(
    req.body,
    ['table_name'],
    '',
    'getGlobalLogsByTable',
    logger
  );

  if (!fieldValidation?.success) {
    return res.status(400).json(fieldValidation);
  }

  try {
    const pool = await connectToDatabase();

    let offset = 0;
    let limit;

    // If page and pageSize are not provided, fetch all records
    if (!page && !pageSize) {
      limit = 'ALL';
    } else {
      offset = (page - 1) * pageSize;
      limit = pageSize;
    }

    const logsResult = await pool
      .request()
      .input('entity_type', sql.VarChar, table_name)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize).query(`
        SELECT 
          gl.log_id,
          gl.application,
          gl.environment,
          gl.correlation_id,
          gl.session_id,
          gl.user_id,
          gl.user_role,
          gl.ip_address,
          gl.device_info,
          gl.event_type,
          gl.entity_type,
          gl.entity_id,
          gl.action,
          gl.request_data,
          gl.response_data,
          gl.status_code,
          gl.duration_ms,
          gl.error_message,
          gl.old_values,
          gl.new_values,
          gl.changed_by,
          gl.remarks,
          gl.source,
          gl.severity,
          gl.timestamp,
          au.first_name + ' ' + au.last_name AS user_name
        FROM global_logs gl
        join admin_users au on gl.user_id = au.id
        WHERE entity_type = @entity_type 
        ORDER BY timestamp DESC
         ${limit === 'ALL' ? '' : 'OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY'}
      `);

    // Get total count for pagination
    const countResult = await pool.request().input('entity_type', sql.VarChar, table_name).query(`
        SELECT COUNT(*) as totalCount 
        FROM global_logs
        WHERE entity_type = @entity_type
      `);

    // Transform into a cleaner format
    const cleanLogs = logsResult?.recordset?.map((log) => {
      let oldValues, newValues, requestData, responseData;
      try {
        oldValues = log.old_values ? JSON.parse(log.old_values) : null;
      } catch {
        oldValues = log.old_values;
      }
      try {
        newValues = log.new_values ? JSON.parse(log.new_values) : null;
      } catch {
        newValues = log.new_values;
      }
      try {
        requestData = log.request_data ? JSON.parse(log.request_data) : null;
      } catch {
        requestData = log.request_data;
      }
      try {
        responseData = log.response_data ? JSON.parse(log.response_data) : null;
      } catch {
        responseData = log.response_data;
      }

      return {
        log_id: log.log_id,
        timestamp: log.timestamp,
        user_role: log.user_role,
        user_id: log.user_id,
        action: log.action,
        event_type: log.event_type,
        entity: { type: log.entity_type, id: log.entity_id },
        old_values: oldValues,
        new_values: newValues,
        request: requestData,
        response: responseData,
        status_code: log.status_code,
        source: log.source,
        severity: log.severity,
        ip_address: log.ip_address,
        device_info: log.device_info,
        user_name: log.user_name,
      };
    });

    return res.status(200).json({
      success: true,
      message: 'Logs fetched successfully',
      data: cleanLogs,
      totalRecords: countResult?.recordset[0]?.totalCount,
    });
  } catch (err) {
    console.error('Error fetching global logs:', err);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: err.message,
    });
  }
};
