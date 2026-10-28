import React from "react";
import { Controller } from "react-hook-form";
import { IconHash, IconTarget, IconClock, IconBolt, IconMessageCircle } from "@tabler/icons-react";
import SimpleSelect from "../../../shared/components/ui/SimpleSelect";

const SimpleInput = React.forwardRef(({ value, onChange, disabled, ...props }, ref) => (
  <input
    ref={ref}
    type="text"
    value={value || ''}
    onChange={onChange}
    disabled={disabled}
    className="cm-simple-input"
    style={{
      width: '100%',
      maxWidth: '100%',
      padding: '6px 8px',
      boxSizing: 'border-box',
      backgroundColor: disabled ? 'var(--cm-navbar-aside-bg)' : 'var(--cm-card-bg)',
      color: disabled ? 'var(--cm-link-color)' : 'var(--cm-text)',
      border: '1px solid var(--cm-border)',
      borderRadius: '6px',
      fontSize: '13px',
      outline: 'none',
      transition: 'all 0.2s ease',
      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
      cursor: disabled ? 'not-allowed' : 'text'
    }}
    onFocus={(e) => {
      e.target.style.borderColor = 'var(--cm-active-blue)';
      e.target.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.1)';
    }}
    onBlur={(e) => {
      e.target.style.borderColor = 'var(--cm-border)';
      e.target.style.boxShadow = '0 1px 2px rgba(0, 0, 0, 0.05)';
    }}
    {...props}
  />
));

SimpleInput.displayName = 'SimpleInput';

const SimpleTextArea = React.forwardRef(({ value, onChange, placeholder, ...props }, ref) => (
  <textarea
    ref={ref}
    value={value || ''}
    onChange={onChange}
    className="cm-simple-textarea"
    rows={3}
    placeholder={placeholder || "Enter your comments here"}
    style={{
      width: '100%',
      maxWidth: '100%',
      padding: '6px 8px',
      boxSizing: 'border-box',
      backgroundColor: 'var(--cm-card-bg)',
      color: 'var(--cm-text)',
      border: '1px solid var(--cm-border)',
      borderRadius: '6px',
      fontSize: '13px',
      fontFamily: 'inherit',
      resize: 'vertical',
      outline: 'none',
      transition: 'all 0.2s ease',
      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
      minHeight: '80px'
    }}
    onFocus={(e) => {
      e.target.style.borderColor = 'var(--cm-active-blue)';
      e.target.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.1)';
    }}
    onBlur={(e) => {
      e.target.style.borderColor = 'var(--cm-border)';
      e.target.style.boxShadow = '0 1px 2px rgba(0, 0, 0, 0.05)';
    }}
    {...props}
  />
));

SimpleTextArea.displayName = 'SimpleTextArea';

/**
 * Give Up: attempted, out of reach -- permanently excludes the problem (and
 * its reviews). Two-step inline confirm because it can't be undone from here.
 */
const GiveUpButton = ({ confirming, disabled, onClick }) => (
  <>
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        width: '100%',
        padding: '6px 16px',
        marginTop: '6px',
        boxSizing: 'border-box',
        background: 'transparent',
        color: confirming ? '#ef4444' : 'var(--cm-link-color)',
        border: `1px solid ${confirming ? '#ef4444' : 'var(--cm-border)'}`,
        borderRadius: '6px',
        fontSize: '12px',
        cursor: disabled ? 'not-allowed' : 'pointer'
      }}
    >
      {confirming ? 'Click again to confirm' : 'Give up on this problem'}
    </button>
    {confirming && (
      <FormHelperText>
        This problem will be permanently removed from sessions and reviews.
      </FormHelperText>
    )}
  </>
);

/**
 * Form Fields component
 */
const FormFields = ({ control, errors }) => (
  <>
    <FormLabel icon={IconHash}>Problem Number</FormLabel>
    <Controller
      name="leetCodeID"
      control={control}
      render={({ field }) => <SimpleInput {...field} disabled />}
    />
    <FormLabel icon={IconTarget}>Title</FormLabel>
    <Controller
      name="title"
      control={control}
      render={({ field }) => (
        <SimpleInput 
          {...field} 
          onChange={(e) => {
            console.log("🔍 Title input changed:", e.target.value);
            field.onChange(e);
          }}
        />
      )}
    />
    <FormLabel icon={IconClock}>Time <span style={{ fontSize: '12px', fontWeight: '400', color: 'var(--cm-link-color)' }}>minutes</span></FormLabel>
    <Controller
      name="timeSpent"
      control={control}
      render={({ field }) => <SimpleInput {...field} />}
    />
    <FormLabel icon={IconBolt} required>Solution Found Status</FormLabel>
    <Controller
      name="success"
      control={control}
      rules={{ required: "Please select an option" }}
      render={({ field: { onChange, value, ...rest } }) => (
        <SimpleSelect
          {...rest}
          value={value || ""}
          onChange={(event) => {
            console.log("Success dropdown changed:", event.target.value);
            onChange(event.target.value);
          }}
          error={Boolean(errors.success)}
        >
          <option value="" disabled>
            Select status
          </option>
          <option value="false">No</option>
          <option value="true">Yes</option>
        </SimpleSelect>
      )}
    />
    {errors.success && (
      <FormHelperText error>{errors.success.message}</FormHelperText>
    )}
    <FormLabel icon={IconTarget} required>Difficulty Level</FormLabel>
    <Controller
      name="difficulty"
      control={control}
      rules={{ required: "Please select a difficulty level" }}
      render={({ field: { onChange, value, ...rest } }) => (
        <SimpleSelect
          {...rest}
          value={value || ""}
          onChange={(event) => {
            console.log("Difficulty dropdown changed:", event.target.value);
            onChange(event.target.value);
          }}
          error={Boolean(errors.difficulty)}
        >
          <option value="" disabled>
            Select difficulty
          </option>
          <option value={1}>Easy</option>
          <option value={2}>Medium</option>
          <option value={3}>Hard</option>
        </SimpleSelect>
      )}
    />
    {errors.difficulty && (
      <FormHelperText error>{errors.difficulty.message}</FormHelperText>
    )}
    <FormLabel icon={IconMessageCircle}>Reflection</FormLabel>
    <Controller
      name="comments"
      control={control}
      render={({ field }) => (
        <SimpleTextArea 
          {...field} 
          placeholder="Why was this challenging? What did you learn? What patterns did you notice?"
        />
      )}
    />
  </>
);

const FormLabel = ({ children, required, icon: IconComponent }) => (
  <label
    className="cm-form-label"
    style={{
      color: 'var(--cm-text)',
      fontSize: '14px',
      fontWeight: '600',
      marginBottom: '4px',
      marginTop: '8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      letterSpacing: '0.025em'
    }}
  >
    {IconComponent && <IconComponent size={16} style={{ color: 'var(--cm-link-color)' }} />}
    {children}
    {required && <span style={{ color: '#ef4444', marginLeft: '2px' }}>*</span>}
  </label>
);

const FormHelperText = ({ children, error }) => (
  <div
    className="cm-form-helper-text"
    style={{
      color: error ? '#ef4444' : 'var(--cm-link-color)',
      fontSize: '10px',
      marginTop: '1px',
      display: 'flex',
      alignItems: 'center',
      gap: '4px'
    }}
  >
    {error && <span>⚠</span>}
    {children}
  </div>
);

export { FormFields, GiveUpButton };
