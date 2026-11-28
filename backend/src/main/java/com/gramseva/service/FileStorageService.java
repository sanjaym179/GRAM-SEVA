package com.gramseva.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;

@Service
public class FileStorageService {
    private static final long MAX_BYTES = 5L * 1024L * 1024L;
    private static final Map<String, String> ALLOWED_MIMES = Map.of(
        "image/jpeg", ".jpg",
        "image/jpg", ".jpg",
        "image/png", ".png",
        "image/webp", ".webp"
    );

    private final Path uploadRoot;

    public FileStorageService(@Value("${gramseva.upload.dir:./uploads}") String uploadDir) throws IOException {
        this.uploadRoot = Path.of(uploadDir).toAbsolutePath().normalize();
        Files.createDirectories(this.uploadRoot);
    }

    public String storeImage(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            return null;
        }
        if (file.getSize() > MAX_BYTES) {
            throw new IllegalArgumentException("Uploaded image exceeds the maximum 5 MB limit.");
        }
        String contentType = file.getContentType();
        if (contentType == null || !ALLOWED_MIMES.containsKey(contentType.toLowerCase())) {
            throw new IllegalArgumentException("Only JPG, JPEG, PNG, and WEBP images are allowed.");
        }

        String ext = ALLOWED_MIMES.get(contentType.toLowerCase());
        String filename = "issue_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().substring(0, 8) + ext;
        Path target = uploadRoot.resolve(filename).normalize();
        if (!target.startsWith(uploadRoot)) {
            throw new IllegalArgumentException("Invalid file destination.");
        }

        try {
            Files.copy(file.getInputStream(), target);
            return "/uploads/" + filename;
        } catch (IOException e) {
            throw new RuntimeException("Failed to store uploaded image.", e);
        }
    }

    public void deleteIfLocalUpload(String imagePath) {
        if (imagePath == null || !imagePath.startsWith("/uploads/")) {
            return;
        }
        String filename = imagePath.substring("/uploads/".length());
        Path target = uploadRoot.resolve(filename).normalize();
        if (target.startsWith(uploadRoot)) {
            try {
                Files.deleteIfExists(target);
            } catch (IOException ignored) {
            }
        }
    }
}
