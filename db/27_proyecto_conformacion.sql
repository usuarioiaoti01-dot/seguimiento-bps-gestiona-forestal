/* =====================================================================================================================
   27 · CONFORMACIÓN DEL PROYECTO: INDIVIDUAL O GRUPAL (decisión del usuario del 14/12/2026)
   Al registrar un proyecto el Director OTI indica si es:
     · INDIVIDUAL  un proyecto por profesional: admite un solo profesional (sus nuevas Órdenes de Servicio o
                   adendas siguen siendo del mismo profesional).
     · GRUPAL      agrupa a varios profesionales al mismo tiempo (lo de siempre).
   sgf.proyecto.conformacion   'INDIVIDUAL' | 'GRUPAL' (NULL = GRUPAL: los proyectos ya registrados no cambian)

   Idempotente. Instalación: después de 26 y antes de 05_verificacion.sql.
   ===================================================================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.proyecto', 'conformacion') IS NULL
    ALTER TABLE sgf.proyecto ADD conformacion VARCHAR(10) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_proyecto_conformacion')
    ALTER TABLE sgf.proyecto ADD CONSTRAINT CK_proyecto_conformacion CHECK (conformacion IS NULL OR conformacion IN ('INDIVIDUAL', 'GRUPAL'));
GO

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'proyecto' AND origen = 'SCRIPT' AND motivo = N'Conformación del proyecto: individual o grupal (27_proyecto_conformacion.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'proyecto', 'MODIFICAR', N'{"tabla":"sgf.proyecto","columnas":["conformacion"]}',
            N'Conformación del proyecto: individual o grupal (27_proyecto_conformacion.sql)', 'SCRIPT');
GO

PRINT 'db/27: conformación del proyecto lista.';
GO
