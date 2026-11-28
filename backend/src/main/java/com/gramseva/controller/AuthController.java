package com.gramseva.controller;

import com.gramseva.dto.AdminLoginRequest;
import com.gramseva.entity.User;
import com.gramseva.repository.UserRepository;
import com.gramseva.security.JwtService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class AuthController {
    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthController(
        UserRepository userRepository,
        PasswordEncoder passwordEncoder,
        JwtService jwtService
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @GetMapping("/auth-status")
    public Map<String, Object> authStatus() {
        boolean hasAdmin = userRepository.findFirstByRole("ADMIN").isPresent();
        return Map.of("setupRequired", !hasAdmin, "envConfigured", false);
    }

    @PostMapping("/setup")
    public ResponseEntity<?> setupFirstAdmin(@RequestBody Map<String, String> body) {
        if (userRepository.findFirstByRole("ADMIN").isPresent()) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("error", "An administrator account already exists."));
        }
        String fullName = body.getOrDefault("fullName", "").trim();
        String email = body.getOrDefault("email", "").trim().toLowerCase();
        String password = body.getOrDefault("password", "");
        String mobile = body.getOrDefault("mobileNumber", "9800000000").trim();

        if (fullName.length() < 2 || email.isEmpty() || password.length() < 8) {
            return ResponseEntity.badRequest()
                .body(Map.of("error", "Valid name, email, and password (min 8 chars) are required."));
        }

        User admin = new User();
        admin.setFullName(fullName);
        admin.setEmail(email);
        admin.setMobileNumber(mobile);
        admin.setPassword(passwordEncoder.encode(password));
        admin.setRole("ADMIN");
        admin = userRepository.save(admin);

        String token = jwtService.generateAdminToken(admin.getUserId(), admin.getEmail(), admin.getFullName());
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
            "token", token,
            "admin", Map.of(
                "userId", admin.getUserId(),
                "fullName", admin.getFullName(),
                "email", admin.getEmail(),
                "role", admin.getRole()
            )
        ));
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@Valid @RequestBody AdminLoginRequest req) {
        User admin = userRepository.findByEmailIgnoreCase(req.email().trim())
            .filter(u -> "ADMIN".equals(u.getRole()))
            .orElse(null);

        if (admin == null || !passwordEncoder.matches(req.password(), admin.getPassword())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of("error", "Invalid administrator email or password."));
        }

        String token = jwtService.generateAdminToken(admin.getUserId(), admin.getEmail(), admin.getFullName());
        return ResponseEntity.ok(Map.of(
            "token", token,
            "admin", Map.of(
                "userId", admin.getUserId(),
                "fullName", admin.getFullName(),
                "email", admin.getEmail(),
                "role", admin.getRole()
            )
        ));
    }
}
