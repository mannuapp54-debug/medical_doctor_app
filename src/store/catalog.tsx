import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useState } from 'react';
import type { Doctor } from '@/data/doctors';
import type { Specialty } from '@/data/specialties';
import { fetchDoctors, fetchHomeBanners, fetchSpecialties, type HomeBanner } from '@/services/api';

type CatalogContextValue = {
  doctors: Doctor[];
  specialties: Specialty[];
  homeBanners: HomeBanner[];
  loading: boolean;
  error: string | null;
  specialtiesLoading: boolean;
  specialtiesError: string | null;
  homeBannersLoading: boolean;
  homeBannersError: string | null;
  refreshDoctors: () => Promise<void>;
  refreshSpecialties: () => Promise<void>;
  refreshHomeBanners: () => Promise<void>;
};

const CatalogContext = createContext<CatalogContextValue | null>(null);

export function CatalogProvider({ children }: PropsWithChildren) {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [homeBanners, setHomeBanners] = useState<HomeBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [specialtiesLoading, setSpecialtiesLoading] = useState(true);
  const [specialtiesError, setSpecialtiesError] = useState<string | null>(null);
  const [homeBannersLoading, setHomeBannersLoading] = useState(true);
  const [homeBannersError, setHomeBannersError] = useState<string | null>(null);

  const refreshDoctors = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDoctors(await fetchDoctors());
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load doctors.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSpecialties = useCallback(async () => {
    setSpecialtiesLoading(true);
    setSpecialtiesError(null);
    try {
      setSpecialties(await fetchSpecialties());
    } catch (requestError) {
      setSpecialtiesError(
        requestError instanceof Error ? requestError.message : 'Unable to load specialties.',
      );
    } finally {
      setSpecialtiesLoading(false);
    }
  }, []);

  const refreshHomeBanners = useCallback(async () => {
    setHomeBannersLoading(true);
    setHomeBannersError(null);
    try {
      setHomeBanners(await fetchHomeBanners());
    } catch (requestError) {
      setHomeBannersError(
        requestError instanceof Error ? requestError.message : 'Unable to load home banners.',
      );
    } finally {
      setHomeBannersLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchDoctors()
      .then((loadedDoctors) => {
        if (active) setDoctors(loadedDoctors);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load doctors.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchSpecialties()
      .then((loadedSpecialties) => {
        if (active) setSpecialties(loadedSpecialties);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setSpecialtiesError(
            requestError instanceof Error ? requestError.message : 'Unable to load specialties.',
          );
        }
      })
      .finally(() => {
        if (active) setSpecialtiesLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchHomeBanners()
      .then((loadedBanners) => {
        if (active) setHomeBanners(loadedBanners);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setHomeBannersError(
            requestError instanceof Error ? requestError.message : 'Unable to load home banners.',
          );
        }
      })
      .finally(() => {
        if (active) setHomeBannersLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <CatalogContext.Provider
      value={{
        doctors,
        specialties,
        homeBanners,
        loading,
        error,
        specialtiesLoading,
        specialtiesError,
        homeBannersLoading,
        homeBannersError,
        refreshDoctors,
        refreshSpecialties,
        refreshHomeBanners,
      }}>
      {children}
    </CatalogContext.Provider>
  );
}

export function useCatalog() {
  const context = useContext(CatalogContext);
  if (!context) throw new Error('useCatalog must be used within CatalogProvider');
  return context;
}
