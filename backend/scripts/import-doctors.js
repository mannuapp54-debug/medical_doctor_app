const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');
const { pool } = require('../db');

const doctorSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  specialty: z.string().trim().min(2).max(80),
  qualification: z.string().trim().min(2).max(160),
  experience: z.number().int().min(0).max(80),
  rating: z.number().min(0).max(5),
  reviews: z.number().int().min(0),
  fee: z.number().positive(),
  location: z.string().trim().min(2).max(180),
  nextAvailable: z.string().trim().min(1).max(40).default('Today'),
  avatar: z.string().max(16).default('Doctor'),
  imageUrl: z.string().url().max(1000).nullable().default(null),
});

async function importDoctors() {
  const filePath = path.resolve(process.argv[2] || 'doctors.json');
  if (!fs.existsSync(filePath)) {
    throw new Error(`Doctor JSON file not found: ${filePath}. Pass the path to your clinic doctor JSON file.`);
  }

  const input = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const parsed = z.array(doctorSchema).min(1).max(2000).safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid doctor data: ${details}`);
  }
  if (new Set(parsed.data.map((doctor) => doctor.id)).size !== parsed.data.length) {
    throw new Error('Doctor IDs must be unique.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const doctor of parsed.data) {
      await connection.execute(
        `INSERT INTO doctors (
          id, name, specialty, qualification, experience, rating, reviews, fee,
          location, next_available, avatar, image_url, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          specialty = VALUES(specialty),
          qualification = VALUES(qualification),
          experience = VALUES(experience),
          rating = VALUES(rating),
          reviews = VALUES(reviews),
          fee = VALUES(fee),
          location = VALUES(location),
          next_available = VALUES(next_available),
          avatar = VALUES(avatar),
          image_url = VALUES(image_url),
          is_active = TRUE`,
        [
          doctor.id,
          doctor.name,
          doctor.specialty,
          doctor.qualification,
          doctor.experience,
          doctor.rating,
          doctor.reviews,
          doctor.fee,
          doctor.location,
          doctor.nextAvailable,
          doctor.avatar,
          doctor.imageUrl,
        ],
      );
    }
    await connection.commit();
    console.log(`Imported ${parsed.data.length} doctors into MySQL.`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

importDoctors()
  .catch((error) => {
    console.error(`Doctor import failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
