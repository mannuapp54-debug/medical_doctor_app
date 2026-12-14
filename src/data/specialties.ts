export type Specialty = {
  id: string;
  name: string;
  doctorSpecialty: string;
  imageUrl: string | null;
  tint: string;
  isActive: boolean;
};

export const specialties: Specialty[] = [
  { id: 'cardiologist', name: 'Cardiologist', doctorSpecialty: 'Cardiologist', imageUrl: null, tint: '#FCE9E8', isActive: true },
  { id: 'dentist', name: 'Dentist', doctorSpecialty: 'Dentist', imageUrl: null, tint: '#EAF0F8', isActive: true },
  { id: 'dermatologist', name: 'Dermatologist', doctorSpecialty: 'Dermatologist', imageUrl: null, tint: '#FFF1D8', isActive: true },
  { id: 'endocrinologist', name: 'Endocrinologist', doctorSpecialty: 'Endocrinologist', imageUrl: null, tint: '#F0EAF8', isActive: true },
  { id: 'ent-specialist', name: 'ENT Specialist', doctorSpecialty: 'ENT Specialist', imageUrl: null, tint: '#E8F1F7', isActive: true },
  { id: 'gastroenterologist', name: 'Gastroenterologist', doctorSpecialty: 'Gastroenterologist', imageUrl: null, tint: '#FCEAF0', isActive: true },
  { id: 'general-physician', name: 'General Physician', doctorSpecialty: 'General Physician', imageUrl: null, tint: '#E4F3F0', isActive: true },
  { id: 'gynecologist', name: 'Gynecologist', doctorSpecialty: 'Gynecologist', imageUrl: null, tint: '#F5EAF3', isActive: true },
  { id: 'neurologist', name: 'Neurologist', doctorSpecialty: 'Neurologist', imageUrl: null, tint: '#F0EAF8', isActive: true },
  { id: 'oncologist', name: 'Oncologist', doctorSpecialty: 'Oncologist', imageUrl: null, tint: '#FCE9E8', isActive: true },
  { id: 'ophthalmologist', name: 'Ophthalmologist', doctorSpecialty: 'Ophthalmologist', imageUrl: null, tint: '#EAF0F8', isActive: true },
  { id: 'orthopedic', name: 'Orthopedic', doctorSpecialty: 'Orthopedic', imageUrl: null, tint: '#E8F1F7', isActive: true },
  { id: 'pediatrician', name: 'Pediatrician', doctorSpecialty: 'Pediatrician', imageUrl: null, tint: '#FCEAF0', isActive: true },
  { id: 'psychiatrist', name: 'Psychiatrist', doctorSpecialty: 'Psychiatrist', imageUrl: null, tint: '#E4F3F0', isActive: true },
  { id: 'pulmonologist', name: 'Pulmonologist', doctorSpecialty: 'Pulmonologist', imageUrl: null, tint: '#FFF1D8', isActive: true },
  { id: 'urologist', name: 'Urologist', doctorSpecialty: 'Urologist', imageUrl: null, tint: '#F5EAF3', isActive: true },
];
