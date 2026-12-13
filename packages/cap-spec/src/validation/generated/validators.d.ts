export interface GeneratedValidator {
  (data: unknown): boolean;
  errors?: Array<{ instancePath: string; message?: string; keyword: string; params: Record<string, unknown> }> | null;
}
export declare const validateReleaseSchema: GeneratedValidator;
export declare const validateDiffSchema: GeneratedValidator;
export declare const validateReceiptSchema: GeneratedValidator;
export declare const validateKeysSchema: GeneratedValidator;
