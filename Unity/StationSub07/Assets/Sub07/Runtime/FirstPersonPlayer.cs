using System.Runtime.CompilerServices;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.SceneManagement;

[assembly: InternalsVisibleTo("Sub07.PlayModeTests")]
[assembly: InternalsVisibleTo("Sub07.Verification")]

namespace Sub07.Runtime
{
    public sealed class FirstPersonPlayer : MonoBehaviour
    {
        private const float Radius = 0.35f;
        private const float StandingHeight = 1.80f;
        private const float CrouchedHeight = 1.20f;
        private const float StandingEye = 1.65f;
        private const float CrouchedEye = 1.05f;
        private const float DegreesPerPixel = 0.002f * Mathf.Rad2Deg;
        private const float PitchLimit = 1.38f * Mathf.Rad2Deg;

        private readonly Collider[] headroom = new Collider[16];
        private CharacterController capsule;
        private Light lamp;
        private float verticalSpeed;
        private bool waitForNeutral;
        private int ignoreInputFrame = -1;

        public Camera Eye { get; private set; }
        public Vector3 Feet => transform.position;
        public float Yaw => transform.eulerAngles.y;
        public float Pitch { get; private set; }
        public bool IsCrouched { get; private set; }
        public bool FlashlightOn => lamp.enabled;
        public bool IsExploring { get; private set; }
        internal bool RouteDriven { get; set; }

        public static FirstPersonPlayer Create(Camera eye)
        {
            var existing = eye.GetComponentInParent<FirstPersonPlayer>();
            if (existing != null)
                return existing;

            var root = new GameObject("许明", typeof(CharacterController), typeof(FirstPersonPlayer));
            // Downward sight lines can hit the controller's rounded shoulder first.
            // Keep its physical contacts, but exclude the player from world queries.
            root.layer = LayerMask.NameToLayer("Ignore Raycast");
            SceneManager.MoveGameObjectToScene(root, eye.gameObject.scene);
            var player = root.GetComponent<FirstPersonPlayer>();
            player.Eye = eye;
            player.capsule = root.GetComponent<CharacterController>();
            player.capsule.radius = Radius;
            player.capsule.skinWidth = 0.035f;
            player.capsule.stepOffset = 0.24f;
            player.capsule.minMoveDistance = 0f;

            Vector3 feet = eye.transform.position - Vector3.up * StandingEye;
            Vector3 angles = eye.transform.eulerAngles;
            eye.transform.SetParent(root.transform, true);
            eye.fieldOfView = 68f;
            var lightObject = new GameObject("白光手电", typeof(Light));
            lightObject.transform.SetParent(eye.transform, false);
            lightObject.transform.localPosition = new Vector3(0.12f, -0.11f, 0.12f);
            player.lamp = lightObject.GetComponent<Light>();
            player.lamp.type = LightType.Spot;
            player.lamp.spotAngle = 40f;
            player.lamp.range = 23f;
            player.lamp.intensity = 5f;
            player.lamp.color = new Color32(255, 244, 227, 255);

            player.RestorePose(feet, angles.y, Mathf.DeltaAngle(0f, angles.x), false, true);
            player.SetExploring(true);
            return player;
        }

        public void RestorePose(Vector3 feet, float yaw, float pitch, bool crouched, bool flashlightOn)
        {
            capsule.enabled = false;
            transform.SetPositionAndRotation(feet, Quaternion.Euler(0f, yaw, 0f));
            SetCrouch(crouched);
            SetPitch(pitch);
            lamp.enabled = flashlightOn;
            verticalSpeed = 0f;
            capsule.enabled = true;
        }

        public void SetExploring(bool exploring)
        {
            if (exploring == IsExploring)
                return;
            IsExploring = exploring;
            SetPointer(exploring && Application.isFocused);
        }

        private void SetPointer(bool locked)
        {
            Cursor.lockState = locked ? CursorLockMode.Locked : CursorLockMode.None;
            Cursor.visible = !locked;
            ReadKeyboard(out Vector2 move, out bool crouch, out bool sprint, out _);
            waitForNeutral = move != Vector2.zero || crouch || sprint;
            ignoreInputFrame = Time.frameCount;
            verticalSpeed = 0f;
        }

        private void OnApplicationFocus(bool focused)
        {
            if (!focused && IsExploring)
                SetPointer(false);
        }

        private void OnDisable()
        {
            if (IsExploring)
                SetExploring(false);
        }

        private void Update()
        {
            if (RouteDriven || !IsExploring || ignoreInputFrame == Time.frameCount || !Application.isFocused)
                return;
            var mouse = Mouse.current;
            if (Cursor.lockState != CursorLockMode.Locked)
            {
                if (mouse != null && mouse.leftButton.wasPressedThisFrame)
                    SetPointer(true);
                return;
            }

            ReadKeyboard(out Vector2 move, out bool crouch, out bool sprint, out bool toggle);
            Step(move, mouse == null ? Vector2.zero : mouse.delta.ReadValue(), crouch, sprint,
                toggle, Time.deltaTime);
        }

        internal static void ReadKeyboard(out Vector2 move, out bool crouch, out bool sprint, out bool toggle)
        {
            var keys = Keyboard.current;
            move = Vector2.zero;
            crouch = sprint = toggle = false;
            if (keys != null)
            {
                if (keys.wKey.isPressed || keys.upArrowKey.isPressed) move.y++;
                if (keys.sKey.isPressed || keys.downArrowKey.isPressed) move.y--;
                if (keys.dKey.isPressed || keys.rightArrowKey.isPressed) move.x++;
                if (keys.aKey.isPressed || keys.leftArrowKey.isPressed) move.x--;
                crouch = keys.cKey.isPressed || keys.ctrlKey.isPressed;
                sprint = keys.shiftKey.isPressed;
                toggle = keys.fKey.wasPressedThisFrame;
            }
        }

        internal void Step(Vector2 move, Vector2 mouseDelta, bool crouch, bool sprint,
            bool toggleLamp, float seconds)
        {
            if (!IsExploring)
                return;
            if (waitForNeutral)
            {
                waitForNeutral = move != Vector2.zero || crouch || sprint;
                move = Vector2.zero;
                mouseDelta = Vector2.zero;
                crouch = IsCrouched && waitForNeutral;
                toggleLamp = false;
            }

            if (crouch != IsCrouched && (crouch || CanStand()))
                SetCrouch(crouch);
            if (toggleLamp)
                lamp.enabled = !lamp.enabled;

            transform.Rotate(0f, mouseDelta.x * DegreesPerPixel, 0f);
            SetPitch(Pitch - mouseDelta.y * DegreesPerPixel);
            var axes = Vector2.ClampMagnitude(move, 1f);
            Vector3 direction = transform.right * axes.x + transform.forward * axes.y;
            float speed = IsCrouched ? 1.12f : sprint ? 4.25f : 2.45f;
            verticalSpeed = capsule.isGrounded ? -2f : verticalSpeed + Physics.gravity.y * seconds;
            capsule.Move((direction * speed + Vector3.up * verticalSpeed) * seconds);
        }

        private void SetCrouch(bool crouched)
        {
            IsCrouched = crouched;
            capsule.height = crouched ? CrouchedHeight : StandingHeight;
            capsule.center = Vector3.up * (0.5f * capsule.height);
            Eye.transform.localPosition = Vector3.up * (crouched ? CrouchedEye : StandingEye);
        }

        private void SetPitch(float value)
        {
            Pitch = Mathf.Clamp(value, -PitchLimit, PitchLimit);
            Eye.transform.localRotation = Quaternion.Euler(Pitch, 0f, 0f);
        }

        private bool CanStand()
        {
            Vector3 from = Feet + Vector3.up * (CrouchedHeight - Radius);
            Vector3 to = Feet + Vector3.up * (StandingHeight - Radius);
            int count = Physics.OverlapCapsuleNonAlloc(from, to, Radius - 0.01f, headroom,
                Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore);
            if (count == headroom.Length)
                return false;
            for (int i = 0; i < count; i++)
                if (headroom[i] != capsule)
                    return false;
            return true;
        }
    }
}
