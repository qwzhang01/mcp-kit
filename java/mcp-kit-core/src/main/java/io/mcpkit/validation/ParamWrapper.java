package io.mcpkit.validation;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import jakarta.validation.constraints.*;

import java.lang.annotation.Annotation;
import java.lang.reflect.Field;

/**
 * Internal wrapper bean used to validate a single parameter value
 * against its BV constraint annotations via the Hibernate Validator.
 *
 * <p>This is an internal implementation detail of ValidationMiddleware.
 */
class ParamWrapper {

    // We use a dynamic approach: store the value and annotations,
    // then create a synthetic bean for validation.
    // For MVP, we do inline constraint checking rather than full BV proxy.

    private final String name;
    private final Object value;
    private final Annotation[] annotations;

    ParamWrapper(String name, Object value, Annotation[] annotations) {
        this.name = name;
        this.value = value;
        this.annotations = annotations;
    }

    String getName() { return name; }
    Object getValue() { return value; }
    Annotation[] getAnnotations() { return annotations; }
}
