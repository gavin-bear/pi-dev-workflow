package example;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
@RestController
public class CaptionApp {
    public static void main(String[] args) {
        SpringApplication.run(CaptionApp.class, args);
    }

    @GetMapping("/caption")
    public String caption(@RequestParam(defaultValue = "Ready") String label) {
        return label;
    }
}
