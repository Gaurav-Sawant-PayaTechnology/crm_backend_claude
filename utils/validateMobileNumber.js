import sql from 'mssql';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import connectToDatabase from '../db/dbConfig.js';

// MOBILE NORMALIZER

function normalizeMobileNumberWithlibPhoneNumber(mobile, defaultCountry = 'IN') {
  if (!mobile || typeof mobile !== 'string' || mobile.trim() === '') {
    return false;
  }

  const cleaned = mobile.trim().replace(/[\s-]/g, '').split('/')[0];

  const phoneNumber = cleaned.startsWith('+')
    ? parsePhoneNumberFromString(cleaned)
    : parsePhoneNumberFromString(cleaned, defaultCountry);

  if (!phoneNumber || !phoneNumber.isValid()) {
    return false;
  }

  if (phoneNumber.country === 'IN') {
    if (!/^[6-9]\d{9}$/.test(phoneNumber.nationalNumber)) {
      return false;
    }
  }

  return phoneNumber.format('E.164');
}

//  DRY RUN (NO UPDATE)

async function dryRun() {
  const pool = await connectToDatabase();

  const result = await pool.request().query(`
    SELECT id, mobile FROM customer_contacts
  `);

  const willUpdate = [];
  const alreadyE164 = [];
  const invalid = [];
  const nullOrEmpty = [];

  for (const row of result.recordset) {
    const original = row.mobile;

    // 1️⃣ Null / empty
    if (!original || typeof original !== 'string' || original.trim() === '') {
      nullOrEmpty.push({ id: row.id, mobile: original });
      continue;
    }

    const cleaned = original.trim().replace(/[\s-]/g, '');

    const phoneNumber = cleaned.startsWith('+')
      ? parsePhoneNumberFromString(cleaned)
      : parsePhoneNumberFromString(cleaned, 'IN');

    // 2️⃣ Invalid number
    if (!phoneNumber || !phoneNumber.isValid()) {
      invalid.push({ id: row.id, mobile: original });
      continue;
    }

    // 3️⃣ Extra validation ONLY for India
    if (phoneNumber.country === 'IN') {
      if (!/^[6-9]\d{9}$/.test(phoneNumber.nationalNumber)) {
        invalid.push({ id: row.id, mobile: original });
        continue;
      }
    }

    const e164 = phoneNumber.format('E.164');

    // 4️⃣ Already perfect
    if (original === e164) {
      alreadyE164.push({
        id: row.id,
        mobile: original,
        country: phoneNumber.country,
      });
      continue;
    }

    // 5️⃣ VALID (any country) but NOT E.164 → UPDATE
    willUpdate.push({
      id: row.id,
      old_mobile: original,
      new_mobile: e164,
      country: phoneNumber.country,
    });
  }

  console.log('\n========= DRY RUN SUMMARY =========');
  console.log(`Will be updated  : ${willUpdate.length}`);
  console.log(`Already E.164    : ${alreadyE164.length}`);
  console.log(`Invalid          : ${invalid.length}`);
  console.log(`Null / Empty     : ${nullOrEmpty.length}`);

  console.log('\n========= WILL BE UPDATED =========');
  console.table(willUpdate);

  console.log('\n========= ALREADY E.164 =========');
  console.table(alreadyE164);

  console.log('\n========= INVALID =========');
  console.table(invalid);

  console.log('\n========= NULL / EMPTY =========');
  console.table(nullOrEmpty);
}

//  ACTUAL UPDATE (SAFE)

async function updateMobiles() {
  const pool = await connectToDatabase();
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    const selectResult = await new sql.Request(transaction).query(`
      SELECT id, mobile
      FROM customer_contacts
    `);

    let updatedCount = 0;

    for (const row of selectResult.recordset) {
      const original = row.mobile;

      // 1️⃣ Null / empty → skip (country_code remains NULL)
      if (!original || typeof original !== 'string' || original.trim() === '') {
        continue;
      }

      const cleaned = original.trim().replace(/[\s-]/g, '');

      const phoneNumber = cleaned.startsWith('+')
        ? parsePhoneNumberFromString(cleaned)
        : parsePhoneNumberFromString(cleaned, 'IN');

      // 2️⃣ Invalid → skip
      if (!phoneNumber || !phoneNumber.isValid()) {
        continue;
      }

      // 3️⃣ Extra validation ONLY for India
      if (phoneNumber.country === 'IN') {
        if (!/^[6-9]\d{9}$/.test(phoneNumber.nationalNumber)) {
          continue;
        }
      }

      const e164 = phoneNumber.format('E.164');
      const countryCode = phoneNumber.countryCallingCode; // 🔥 HERE

      // 4️⃣ Already E.164 AND country_code already correct → skip
      if (original === e164) {
        // Still update country_code if missing
        await new sql.Request(transaction)
          .input('country_code', sql.VarChar(5), countryCode)
          .input('id', sql.Int, row.id).query(`
            UPDATE customer_contacts
            SET country_code = @country_code,
                updated_at = GETDATE()
            WHERE id = @id AND country_code IS NULL
          `);
        continue;
      }

      // 5️⃣ UPDATE mobile + country_code
      await new sql.Request(transaction)
        .input('mobile', sql.VarChar(20), e164)
        .input('country_code', sql.VarChar(5), countryCode)
        .input('id', sql.Int, row.id).query(`
          UPDATE customer_contacts
          SET mobile = @mobile,
              country_code = @country_code,
              updated_at = GETDATE()
          WHERE id = @id
        `);

      updatedCount++;
    }

    await transaction.commit();
    console.log(`✅ Updated ${updatedCount} records (E.164 + country_code)`);
  } catch (err) {
    await transaction.rollback();
    console.error('❌ Transaction rolled back:', err);
  }
}

//  Run this first
//dryRun();

//  Uncomment ONLY after verification
//updateMobiles();
export { normalizeMobileNumberWithlibPhoneNumber };
