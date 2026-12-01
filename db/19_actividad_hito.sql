/* =====================================================================
   19_actividad_hito.sql – Hitos del plan de trabajo
   Idempotente: se puede ejecutar más de una vez.

   Un hito equivale a un entregable del TDR y agrupa las actividades del plan:
     HITO 0 - PLAN DE TRABAJO   solo si el TDR exige presentar un plan o cronograma; su actividad es la elaboración del
                                plan y dura los días que el TDR fija para presentarlo.
     HITO n - n-ÉSIMO ENTREGABLE el entregable n de la Orden de Servicio (sgf.actividad.entregable_servicio_id).
   sgf.actividad.hito_numero    NULL = sin hito (planes de contrato con adendas, GF2026); 0 = plan de trabajo;
                                n = entregable n.
   Las actividades ya vinculadas a un entregable quedan en su hito.
   Instalación: después de 18 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.actividad', 'hito_numero') IS NULL
    ALTER TABLE sgf.actividad ADD hito_numero TINYINT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_actividad_hito_numero')
    ALTER TABLE sgf.actividad ADD CONSTRAINT CK_actividad_hito_numero CHECK (hito_numero IS NULL OR hito_numero <= 60);
GO

-- Actividades ya vinculadas a un entregable: su hito es el número del entregable
IF EXISTS (SELECT 1 FROM sgf.actividad a JOIN sgf.entregable_servicio e ON e.entregable_servicio_id = a.entregable_servicio_id WHERE a.hito_numero IS NULL)
BEGIN
    BEGIN TRANSACTION;
    UPDATE a SET hito_numero = e.numero, modificado_por = N'db/19'
    FROM sgf.actividad a JOIN sgf.entregable_servicio e ON e.entregable_servicio_id = a.entregable_servicio_id
    WHERE a.hito_numero IS NULL;
    DECLARE @n INT = @@ROWCOUNT;
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'db/19', 'actividad', 'MODIFICAR', CONCAT('{"actividades_con_hito":', @n, '}'),
            N'Hitos del plan: cada actividad vinculada a un entregable queda en el hito de ese entregable', 'SCRIPT');
    COMMIT;
END
GO

-- Verificación
SELECT hito_numero, COUNT(*) AS actividades FROM sgf.actividad WHERE activo = 1 GROUP BY hito_numero ORDER BY hito_numero;
PRINT 'db/19: hito_numero listo.';
GO
